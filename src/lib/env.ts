declare const process: {
  env: Record<string, string | undefined>;
};

const clean = (value?: string): string => (value || '').replace(/^\uFEFF/, '').trim();

export const env = {
  supabaseUrl: clean(process.env.EXPO_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: clean(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY),
  webPushVapidPublicKey: clean(process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY),
  googleDriveScriptUrl: clean(process.env.EXPO_PUBLIC_GDRIVE_SCRIPT_URL),
  photoProofScriptUrl: clean(process.env.EXPO_PUBLIC_PHOTO_PROOF_SCRIPT_URL),
  googleDriveRootFolderId: clean(process.env.EXPO_PUBLIC_GDRIVE_ROOT_FOLDER_ID),
  inventoryUrl: clean(process.env.EXPO_PUBLIC_INVENTORY_URL),
};
