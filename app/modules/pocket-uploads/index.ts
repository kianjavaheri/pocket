import { type EventSubscription, requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export interface NativeUpload {
  id: string;
  versionId: string;
  name: string;
  size: number;
  sent: number;
  state: 'sending' | 'finishing' | 'done' | 'failed';
  error?: string;
  /** Done: the server's answer, as JSON. Missing when it got lost on the way. */
  result?: string;
  /** What `start` was given. */
  meta: string;
}

type Native = {
  start(id: string, versionId: string, name: string, uri: string, partSize: number, apiUrl: string, body: string, meta: string): Promise<void>;
  jobs(): Promise<NativeUpload[]>;
  retry(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  removeAll(): Promise<void>;
  stayAwake(on: boolean): void;
  addListener(event: 'onChange', fn: (job: NativeUpload) => void): EventSubscription;
};

/** Uploads iOS carries on with by itself. Null elsewhere, and in an iPhone build from before this existed. */
export const nativeUploads = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('PocketUploads') : null;
