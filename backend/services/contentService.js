import { db } from '../config/database.js';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import ffmpeg from 'fluent-ffmpeg';
import ffprobeStatic from 'ffprobe-static';

// Set ffprobe path
ffmpeg.setFfprobePath(ffprobeStatic.path);

class ContentService {
  /**
   * Process uploaded file and extract metadata
   */
  static async processUploadedFile(file, metadata = {}) {
    try {
      const filePath = file.path;
      const fileBuffer = await fs.readFile(filePath);
      
      // Generate checksum
      const checksum = crypto.createHash('sha256').update(fileBuffer).digest('hex');
      
      // Get file stats
      const stats = await fs.stat(filePath);
      
      let duration = null;
      let mimeType = file.mimetype;

      // Extract video duration if it's a video file
      if (mimeType.startsWith('video/')) {
        try {
          duration = await this.extractVideoDuration(filePath);
        } catch (error) {
          console.warn('Could not extract video duration:', error.message);
        }
      }

      return {
        file_path: file.path,
        file_size: stats.size,
        mime_type: mimeType,
        checksum: `sha256:${checksum}`,
        duration_seconds: duration,
        ...metadata
      };
    } catch (error) {
      console.error('Process uploaded file error:', error);
      throw error;
    }
  }

  /**
   * Extract video duration using ffprobe
   */
  static async extractVideoDuration(filePath) {
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(filePath, (err, metadata) => {
        if (err) {
          reject(err);
          return;
        }

        const duration = metadata.format.duration;
        if (duration) {
          resolve(Math.round(duration));
        } else {
          reject(new Error('Could not determine video duration'));
        }
      });
    });
  }

  /**
   * Create content record
   */
  static async createContent(contentData, tenantId) {
    try {
      const [result] = await db.execute(
        `INSERT INTO content (
          title, description, type, file_path, file_size, 
          mime_type, checksum, duration_seconds, active, tenant_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          contentData.title,
          contentData.description || null,
          contentData.type,
          contentData.file_path,
          contentData.file_size,
          contentData.mime_type,
          contentData.checksum,
          contentData.duration_seconds,
          true,
          tenantId
        ]
      );

      // Get created content
      const [content] = await db.execute(
        'SELECT * FROM content WHERE id = ?',
        [result.insertId]
      );

      return content[0];
    } catch (error) {
      console.error('Create content error:', error);
      throw error;
    }
  }

  /**
   * Get content by device
   */
  static async getContentByDevice(deviceId) {
    try {
      const [content] = await db.execute(`
        SELECT 
          c.*,
          p.id as playlist_id,
          p.order_index,
          p.duration_seconds as playlist_duration
        FROM content c
        LEFT JOIN playlists p ON c.id = p.content_id AND p.device_id = ?
        WHERE c.active = true
        ORDER BY p.order_index ASC, c.created_at DESC
      `, [deviceId]);

      return content;
    } catch (error) {
      console.error('Get content by device error:', error);
      throw error;
    }
  }

  /**
   * Delete content and cleanup file
   */
  static async deleteContent(contentId, tenantId) {
    try {
      // Get content info
      const [content] = await db.execute(
        'SELECT file_path FROM content WHERE id = ? AND tenant_id = ?',
        [contentId, tenantId]
      );

      if (content.length === 0) {
        throw new Error('Content not found');
      }

      // Delete from database (cascade will handle playlists)
      await db.execute(
        'DELETE FROM content WHERE id = ? AND tenant_id = ?',
        [contentId, tenantId]
      );

      // Delete physical file
      if (content[0].file_path) {
        try {
          await fs.unlink(content[0].file_path);
        } catch (error) {
          console.warn('Could not delete file:', error.message);
        }
      }

      return true;
    } catch (error) {
      console.error('Delete content error:', error);
      throw error;
    }
  }

  /**
   * Validate image duration (must be multiple of 5)
   */
  static validateImageDuration(duration) {
    if (!duration || duration < 5) return 5;
    return Math.round(duration / 5) * 5;
  }
}

export default ContentService;