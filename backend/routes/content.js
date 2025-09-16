import express from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from '../config/database.js';
import { authenticateToken } from '../middleware/auth.js';
import ContentService from '../services/contentService.js';
import DeviceService from '../services/deviceService.js';


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const tenantId = req.user?.tenant_id || 'default';
    const uploadPath = `uploads/tenant_${tenantId}`;
    
    // Create directory if it doesn't exist
    import('fs').then(fs => {
      fs.mkdirSync(uploadPath, { recursive: true });
      cb(null, uploadPath);
    });
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ 
  storage,
  limits: {
    fileSize: 100 * 1024 * 1024 // 100MB
  },
  fileFilter: (req, file, cb) => {
    // Allow images and videos only
    const allowedTypes = /jpeg|jpg|png|gif|webp|mp4|mov|avi|webm|mkv/;
    const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = allowedTypes.test(file.mimetype);

    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Invalid file type. Only images and videos are allowed.'));
    }
  }
});


// Public content endpoint (no authentication required)
router.get('/public/content', async (req, res) => {
  try {
    const { deviceId } = req.query;
    
    if (!deviceId) {
      return res.status(400).json({ error: 'Device ID é obrigatório' });
    }

    // Get device manifest
    const manifest = await DeviceService.getDeviceManifest(deviceId);

    res.json({
      success: true,
      data: manifest,
      device_id: deviceId,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Public content error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Erro ao buscar conteúdo público' 
    });
  }
});

// Apply authentication middleware to all other routes
router.use(authenticateToken);

// Get all content for admin
router.get('/', async (req, res) => {
  try {
    const tenantId = req.user?.tenant_id || 1;
    const [rows] = await db.execute(
      'SELECT * FROM content WHERE active = true AND tenant_id = ? ORDER BY created_at DESC',
      [tenantId]
    );
    
    res.json({
      success: true,
      data: rows
    });
  } catch (error) {
    console.error('Get content error:', error);
    res.status(500).json({ 
      success: false,
      error: 'Internal server error' 
    });
  }
});

// Create content with file upload
router.post('/', upload.single('file'), async (req, res) => {
  try {
    const { title, description, device_id } = req.body;
    const file = req.file;
    const tenantId = req.user?.tenant_id || 1;

    if (!file) {
      return res.status(400).json({
        success: false,
        error: 'File is required'
      });
    }

    // Determine content type
    const ext = path.extname(file.originalname).toLowerCase();
    let contentType = 'image';
    if (['.mp4', '.avi', '.mov', '.wmv', '.webm', '.mkv'].includes(ext)) {
      contentType = 'video';
    }

    // Process uploaded file
    const fileMetadata = await ContentService.processUploadedFile(file, {
      title: title || file.originalname,
      description,
      type: contentType
    });

    // Create content record
    const content = await ContentService.createContent(fileMetadata, tenantId);

    let playlistEntry = null;
    
    // Add to device playlist if device_id provided
    if (device_id) {
      const duration = contentType === 'image' ? 10 : null; // Default 10s for images
      playlistEntry = await DeviceService.addContentToPlaylist(device_id, content.id, tenantId, duration);
      
      // Get updated manifest and broadcast to device
      const manifest = await DeviceService.getDeviceManifest(device_id);
      
      if (req.app.get('io')) {
        req.app.get('io').broadcastToDevice(parseInt(device_id), 'playlist:update', {
          device_id: parseInt(device_id),
          manifest
        });
      }
    }

    res.status(201).json({
      success: true,
      content,
      playlist_entry: playlistEntry
    });
  } catch (error) {
    console.error('Create content error:', error);
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Get content by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.user?.tenant_id || 1;
    const [rows] = await db.execute(
      'SELECT * FROM content WHERE id = ? AND tenant_id = ?',
      [id, tenantId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Content not found' });
    }

    res.json(rows[0]);
  } catch (error) {
    console.error('Get content by ID error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update content
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, type, url, duration, active } = req.body;
    
    // Check if content exists
    const tenantId = req.user?.tenant_id || 1;
    const [existingRows] = await db.execute(
      'SELECT * FROM content WHERE id = ? AND tenant_id = ?',
      [id, tenantId]
    );
    
    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'Content not found' });
    }

    // Update content
    await db.execute(
      'UPDATE content SET title = ?, type = ?, url = ?, duration = ?, active = ? WHERE id = ? AND tenant_id = ?',
      [
        title || existingRows[0].title,
        type || existingRows[0].type,
        url || existingRows[0].url,
        duration !== undefined ? parseInt(duration) : existingRows[0].duration,
        active !== undefined ? active : existingRows[0].active,
        id,
        tenantId
      ]
    );

    // Get updated content
    const [updatedRows] = await db.execute(
      'SELECT * FROM content WHERE id = ?',
      [id]
    );

    const updatedContent = updatedRows[0];

    // Notify all devices about content update
    broadcastToDevice('all', {
      type: 'CONTENT_UPDATED',
      action: 'updated',
      content: updatedContent
    });

    res.json(updatedContent);
  } catch (error) {
    console.error('Update content error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete content
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    // Check if content exists
    const tenantId = req.user?.tenant_id || 1;
    const [existingRows] = await db.execute(
      'SELECT * FROM content WHERE id = ? AND tenant_id = ?',
      [id, tenantId]
    );
    
    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'Content not found' });
    }

    // Delete from database
    await db.execute(
      'DELETE FROM content WHERE id = ? AND tenant_id = ?',
      [id, tenantId]
    );
    
    // Notify all devices about content deletion
    broadcastToDevice('all', {
      type: 'CONTENT_UPDATED',
      action: 'deleted',
      contentId: id
    });
    
    res.json({ message: 'Content deleted successfully' });
  } catch (error) {
    console.error('Delete content error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get content stats
router.get('/stats/summary', async (req, res) => {
  try {
    // Get total count
    const tenantId = req.user?.tenant_id || 1;
    const [totalRows] = await db.execute('SELECT COUNT(*) as total FROM content WHERE tenant_id = ?', [tenantId]);
    const total = totalRows[0].total;

    // Get active/inactive counts
    const [activeRows] = await db.execute('SELECT COUNT(*) as active FROM content WHERE active = true AND tenant_id = ?', [tenantId]);
    const active = activeRows[0].active;
    const inactive = total - active;

    // Get counts by type
    const [typeRows] = await db.execute(
      'SELECT type, COUNT(*) as count FROM content WHERE tenant_id = ? GROUP BY type',
      [tenantId]
    );
    
    const by_type = {
      video: 0,
      image: 0,
      text: 0,
      url: 0
    };
    
    typeRows.forEach(row => {
      by_type[row.type] = row.count;
    });

    const stats = {
      total,
      active,
      inactive,
      by_type
    };

    res.json(stats);
  } catch (error) {
    console.error('Get stats error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;