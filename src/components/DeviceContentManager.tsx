import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { 
  Upload, 
  Image, 
  Video, 
  Trash2, 
  GripVertical, 
  Save, 
  X,
  Clock,
  FileText
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import api from '../utils/api';
import toast from 'react-hot-toast';

interface Device {
  id: string;
  nome: string;
  localizacao: string;
}

interface PlaylistItem {
  playlist_id: number;
  content_id: number;
  title: string;
  type: 'video' | 'image';
  file_path: string;
  mime_type: string;
  order_index: number;
  duration_seconds: number | null;
  playlist_duration: number | null;
}

interface DeviceContentManagerProps {
  device: Device;
  isOpen: boolean;
  onClose: () => void;
}

// Sortable Item Component
const SortablePlaylistItem: React.FC<{
  item: PlaylistItem;
  onUpdateDuration: (playlistId: number, duration: number) => void;
  onRemove: (playlistId: number) => void;
}> = ({ item, onUpdateDuration, onRemove }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
  } = useSortable({ id: item.playlist_id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const getTypeIcon = () => {
    return item.type === 'video' ? (
      <Video className="h-5 w-5 text-purple-600" />
    ) : (
      <Image className="h-5 w-5 text-green-600" />
    );
  };

  const getDuration = () => {
    if (item.type === 'video') {
      return item.duration_seconds ? `${item.duration_seconds}s` : 'Auto';
    }
    return item.playlist_duration || 10;
  };

  const handleDurationChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseInt(e.target.value);
    if (value >= 5 && value <= 300) {
      // Round to nearest 5
      const roundedValue = Math.round(value / 5) * 5;
      onUpdateDuration(item.playlist_id, roundedValue);
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="bg-white border border-gray-200 rounded-lg p-4 flex items-center space-x-4 hover:shadow-md transition-shadow"
    >
      {/* Drag Handle */}
      <div
        {...attributes}
        {...listeners}
        className="cursor-grab hover:cursor-grabbing text-gray-400 hover:text-gray-600"
      >
        <GripVertical className="h-5 w-5" />
      </div>

      {/* Content Info */}
      <div className="flex items-center space-x-3 flex-1">
        {getTypeIcon()}
        <div className="flex-1 min-w-0">
          <h4 className="text-sm font-medium text-gray-900 truncate">
            {item.title}
          </h4>
          <p className="text-xs text-gray-500">
            {item.type} • {item.mime_type}
          </p>
        </div>
      </div>

      {/* Duration Control */}
      <div className="flex items-center space-x-2">
        <Clock className="h-4 w-4 text-gray-400" />
        {item.type === 'image' ? (
          <input
            type="number"
            min="5"
            max="300"
            step="5"
            value={item.playlist_duration || 10}
            onChange={handleDurationChange}
            className="w-16 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        ) : (
          <span className="text-sm text-gray-600 w-16 text-center">
            {getDuration()}
          </span>
        )}
        <span className="text-xs text-gray-500">s</span>
      </div>

      {/* Remove Button */}
      <button
        onClick={() => onRemove(item.playlist_id)}
        className="text-red-600 hover:text-red-800 p-1 rounded transition-colors"
        title="Remover da playlist"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
};

const DeviceContentManager: React.FC<DeviceContentManagerProps> = ({
  device,
  isOpen,
  onClose,
}) => {
  const queryClient = useQueryClient();
  const [playlist, setPlaylist] = useState<PlaylistItem[]>([]);
  const [isDragAndDropEnabled, setIsDragAndDropEnabled] = useState(true);
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Fetch device playlist
  const { data: playlistData, isLoading } = useQuery({
    queryKey: ['device-playlist', device.id],
    queryFn: async () => {
      const response = await api.get(`/playlists/device/${device.id}`);
      return response.data.data;
    },
    enabled: isOpen,
  });

  // Update local playlist when data changes
  useEffect(() => {
    if (playlistData) {
      setPlaylist(playlistData);
    }
  }, [playlistData]);

  // Upload content mutation
  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('title', file.name);
      formData.append('device_id', device.id);

      const response = await api.post('/content', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device-playlist', device.id] });
      setUploadFile(null);
      toast.success('Arquivo enviado com sucesso!');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Erro ao enviar arquivo');
    },
  });

  // Save playlist order mutation
  const saveOrderMutation = useMutation({
    mutationFn: async (playlistData: PlaylistItem[]) => {
      const payload = {
        playlist: playlistData.map((item, index) => ({
          playlist_id: item.playlist_id,
          order_index: index,
          duration_seconds: item.type === 'image' ? item.playlist_duration : null,
        })),
      };

      const response = await api.post(`/playlists/device/${device.id}/reorder`, payload);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device-playlist', device.id] });
      toast.success('Playlist atualizada com sucesso!');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Erro ao salvar playlist');
    },
  });

  // Remove item mutation
  const removeMutation = useMutation({
    mutationFn: async (playlistId: number) => {
      const response = await api.delete(`/playlists/device/${device.id}/content/${playlistId}`);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device-playlist', device.id] });
      toast.success('Item removido da playlist');
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || 'Erro ao remover item');
    },
  });

  const handleDragEnd = (event: any) => {
    const { active, over } = event;

    if (active.id !== over.id) {
      setPlaylist((items) => {
        const oldIndex = items.findIndex((item) => item.playlist_id === active.id);
        const newIndex = items.findIndex((item) => item.playlist_id === over.id);

        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const handleUpdateDuration = (playlistId: number, duration: number) => {
    setPlaylist((items) =>
      items.map((item) =>
        item.playlist_id === playlistId
          ? { ...item, playlist_duration: duration }
          : item
      )
    );
  };

  const handleRemoveItem = (playlistId: number) => {
    if (confirm('Tem certeza que deseja remover este item da playlist?')) {
      removeMutation.mutate(playlistId);
    }
  };

  const handleSaveOrder = () => {
    saveOrderMutation.mutate(playlist);
  };

  const handleFileUpload = () => {
    if (uploadFile) {
      uploadMutation.mutate(uploadFile);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-gray-600 bg-opacity-50 overflow-y-auto h-full w-full z-50">
      <div className="relative top-4 mx-auto p-5 border w-full max-w-4xl shadow-lg rounded-md bg-white">
        {/* Header */}
        <div className="flex justify-between items-center mb-6">
          <div>
            <h3 className="text-xl font-semibold text-gray-900">
              Gerenciar Playlist - {device.nome}
            </h3>
            <p className="text-sm text-gray-600">{device.localizacao}</p>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600 transition-colors"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Upload Section */}
        <div className="mb-6 p-4 border-2 border-dashed border-gray-300 rounded-lg">
          <div className="text-center">
            <Upload className="mx-auto h-12 w-12 text-gray-400" />
            <div className="mt-4">
              <label htmlFor="file-upload" className="cursor-pointer">
                <span className="mt-2 block text-sm font-medium text-gray-900">
                  Clique para fazer upload ou arraste arquivos aqui
                </span>
                <input
                  id="file-upload"
                  name="file-upload"
                  type="file"
                  className="sr-only"
                  accept="image/*,video/*"
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                />
              </label>
              <p className="mt-1 text-xs text-gray-500">
                PNG, JPG, GIF, MP4, MOV até 100MB
              </p>
            </div>
          </div>

          {uploadFile && (
            <div className="mt-4 flex items-center justify-between p-3 bg-blue-50 rounded-lg">
              <div className="flex items-center space-x-3">
                <FileText className="h-5 w-5 text-blue-600" />
                <span className="text-sm font-medium text-blue-900">
                  {uploadFile.name}
                </span>
              </div>
              <div className="flex space-x-2">
                <button
                  onClick={handleFileUpload}
                  disabled={uploadMutation.isPending}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-sm px-3 py-1 rounded transition-colors disabled:opacity-50"
                >
                  {uploadMutation.isPending ? 'Enviando...' : 'Enviar'}
                </button>
                <button
                  onClick={() => setUploadFile(null)}
                  className="text-gray-600 hover:text-gray-800 text-sm px-3 py-1 rounded transition-colors"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Playlist Section */}
        <div className="mb-6">
          <div className="flex justify-between items-center mb-4">
            <h4 className="text-lg font-medium text-gray-900">
              Playlist ({playlist.length} itens)
            </h4>
            <button
              onClick={handleSaveOrder}
              disabled={saveOrderMutation.isPending}
              className="bg-green-600 hover:bg-green-700 text-white font-medium py-2 px-4 rounded-lg transition-colors disabled:opacity-50 flex items-center"
            >
              <Save className="h-4 w-4 mr-2" />
              {saveOrderMutation.isPending ? 'Salvando...' : 'Salvar Ordem'}
            </button>
          </div>

          {isLoading ? (
            <div className="text-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto"></div>
              <p className="mt-2 text-sm text-gray-600">Carregando playlist...</p>
            </div>
          ) : playlist.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <FileText className="mx-auto h-12 w-12 text-gray-400 mb-4" />
              <p>Nenhum item na playlist</p>
              <p className="text-sm">Faça upload de arquivos para começar</p>
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={playlist.map(item => item.playlist_id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="space-y-3">
                  {playlist.map((item) => (
                    <SortablePlaylistItem
                      key={item.playlist_id}
                      item={item}
                      onUpdateDuration={handleUpdateDuration}
                      onRemove={handleRemoveItem}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
        </div>

        {/* Instructions */}
        <div className="bg-gray-50 rounded-lg p-4">
          <h5 className="text-sm font-medium text-gray-900 mb-2">Instruções:</h5>
          <ul className="text-xs text-gray-600 space-y-1">
            <li>• Arraste os itens para reordenar a playlist</li>
            <li>• Para imagens, defina a duração em passos de 5 segundos (5s, 10s, 15s...)</li>
            <li>• Vídeos usam sua duração original automaticamente</li>
            <li>• Clique em "Salvar Ordem" para aplicar as alterações ao dispositivo</li>
          </ul>
        </div>

        {/* Footer */}
        <div className="flex justify-end mt-6">
          <button
            onClick={onClose}
            className="bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium py-2 px-4 rounded-lg transition-colors"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeviceContentManager;