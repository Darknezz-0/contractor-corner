// Storage adapter — Supabase Storage (private `job-photos` bucket).
// Port of v2's StorageProvider interface (`put` / `getUrl`), new
// implementation. Paths are `<workspace_id>/<job_id>/<uuid>.<ext>` so a
// path alone proves tenancy (v2 used `jobs/<jobId>/…` with no workspace
// segment). The bucket is PRIVATE: reads go through 1-hour signed URLs
// minted server-side, never public URLs. No signed URL is stored in the DB.

import { createServiceSupabaseClient } from "@/lib/supabase/server";

export const JOB_PHOTOS_BUCKET = "job-photos";
export const SIGNED_URL_EXPIRY_SECONDS = 3600; // 1 hour
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB cap, server-side

export interface StorageProvider {
  name: string;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  getUrl(key: string): Promise<string>;
  remove(key: string): Promise<void>;
  removeMany(keys: string[]): Promise<void>;
}

export const storageAdapter: StorageProvider = {
  name: "supabase_storage",

  async put(key, bytes, contentType) {
    const admin = createServiceSupabaseClient();
    const { error } = await admin.storage
      .from(JOB_PHOTOS_BUCKET)
      .upload(key, bytes, { contentType, upsert: false });
    if (error) throw new Error(`Photo upload failed: ${error.message}`);
  },

  async getUrl(key) {
    const admin = createServiceSupabaseClient();
    const { data, error } = await admin.storage
      .from(JOB_PHOTOS_BUCKET)
      .createSignedUrl(key, SIGNED_URL_EXPIRY_SECONDS);
    if (error || !data?.signedUrl) {
      throw new Error(`Could not open that photo: ${error?.message ?? "unknown error"}`);
    }
    return data.signedUrl;
  },

  async remove(key) {
    const admin = createServiceSupabaseClient();
    const { error } = await admin.storage.from(JOB_PHOTOS_BUCKET).remove([key]);
    if (error) throw new Error(`Photo delete failed: ${error.message}`);
  },

  async removeMany(keys) {
    if (keys.length === 0) return;
    const admin = createServiceSupabaseClient();
    const { error } = await admin.storage.from(JOB_PHOTOS_BUCKET).remove(keys);
    if (error) throw new Error(`Photo delete failed: ${error.message}`);
  },
};

/** Human label for Setup's Connected services rows (never the raw name). */
export const STORAGE_HUMAN_LABEL = "Supabase Storage";
