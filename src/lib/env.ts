declare const process: {
  env: Record<string, string | undefined>;
};

export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL || '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '',
  webPushVapidPublicKey: process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY || '',
  googleDriveScriptUrl: process.env.EXPO_PUBLIC_GDRIVE_SCRIPT_URL || '',
  photoProofScriptUrl: process.env.EXPO_PUBLIC_PHOTO_PROOF_SCRIPT_URL || '',
  googleDriveRootFolderId: process.env.EXPO_PUBLIC_GDRIVE_ROOT_FOLDER_ID || '',
  inventoryUrl: process.env.EXPO_PUBLIC_INVENTORY_URL || '',
};
