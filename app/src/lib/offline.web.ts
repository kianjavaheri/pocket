// Browsers stream everything; offline files are a native-app feature.
export const offlineSupported = false;
export const scanDownloads = (): Record<string, string> => ({});
export const downloadVersion = async (): Promise<string> => {
  throw new Error('Offline downloads are not available on web');
};
export const deleteDownload = (_uri: string) => {};
export const downloadsSize = () => 0;
