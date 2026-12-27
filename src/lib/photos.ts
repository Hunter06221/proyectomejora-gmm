import { supabase } from './db';
import { blobToDataUrl, videoExt } from './ui';

/** Sube fotos (data URL) del historial de un caso y devuelve sus direcciones. Sin Supabase (demo) las deja como están. */
export async function uploadCommentPhotos(failureId: string, commentId: string, dataUrls: string[]): Promise<string[]> {
  if (!supabase || !dataUrls.length) return dataUrls;
  return Promise.all(dataUrls.map(async (d, i) => {
    const blob = await (await fetch(d)).blob();
    const path = `${failureId}/c-${commentId}-${i}.jpg`;
    const { error } = await supabase!.storage.from('failure-photos').upload(path, blob, { contentType: 'image/jpeg' });
    if (error) throw error;
    return supabase!.storage.from('failure-photos').getPublicUrl(path).data.publicUrl;
  }));
}

/** Sube fotos (data URL) de un comentario de orden de trabajo (bucket failure-photos, carpeta wo/<ot>/). */
export async function uploadWorkOrderCommentPhotos(workOrderId: string, commentId: string, dataUrls: string[]): Promise<string[]> {
  if (!supabase || !dataUrls.length) return dataUrls;
  return Promise.all(dataUrls.map(async (d, i) => {
    const blob = await (await fetch(d)).blob();
    const path = `wo/${workOrderId}/c-${commentId}-${i}.jpg`;
    const { error } = await supabase!.storage.from('failure-photos').upload(path, blob, { contentType: 'image/jpeg' });
    if (error) throw error;
    return supabase!.storage.from('failure-photos').getPublicUrl(path).data.publicUrl;
  }));
}

/** Sube videos de un comentario de orden de trabajo (mismo bucket y límites que fallas). */
export async function uploadWorkOrderCommentVideos(workOrderId: string, commentId: string, videos: { blob: Blob }[]): Promise<string[]> {
  if (!videos.length) return [];
  if (!supabase) return Promise.all(videos.map((v) => blobToDataUrl(v.blob)));
  return Promise.all(videos.map(async (v, i) => {
    const path = `wo/${workOrderId}/v-${commentId}-${i}.${videoExt(v.blob.type)}`;
    const { error } = await supabase!.storage.from('failure-photos').upload(path, v.blob, { contentType: v.blob.type || 'video/webm' });
    if (error) throw error;
    return supabase!.storage.from('failure-photos').getPublicUrl(path).data.publicUrl;
  }));
}
