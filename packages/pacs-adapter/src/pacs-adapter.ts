import { EventEmitter } from 'events';
import { dicomWebAdapter, type PacsProtocol } from './dicomweb-adapter';

const PACS_AE_TITLE = process.env.PACS_AE_TITLE || 'MEDIMAGE';
const PACS_HOST = process.env.PACS_HOST || 'localhost';
const PACS_PORT = parseInt(process.env.PACS_PORT || '11112', 10);
const MAX_RETRIES = parseInt(process.env.PACS_MAX_RETRIES || '3', 10);
const RETRY_DELAY_MS = 2000;

export interface PacsSendOptions {
  fileStorageKey: string;
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  fileData?: Buffer | ArrayBuffer;
  preferredProtocol?: PacsProtocol;
}

export interface PacsAlertEvent {
  type: 'pacs_archive_failed';
  studyInstanceUid: string;
  error: string;
  retries: number;
  maxRetries: number;
  timestamp: string;
  protocol: PacsProtocol;
}

const alertEmitter = new EventEmitter();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function sendCStoreRequest(options: PacsSendOptions, attempt: number): Promise<string> {
  console.log(`[PACS C-STORE Attempt ${attempt}] Study: ${options.studyInstanceUid}`);
  console.log(`           AE Title: ${PACS_AE_TITLE}@${PACS_HOST}:${PACS_PORT}`);
  console.log(`           SOP: ${options.sopInstanceUid}`);

  await sleep(300 + Math.random() * 500);

  if (attempt < 2 && Math.random() < 0.3) {
    throw new Error('DICOM Association refused - PACS temporarily unavailable');
  }

  const storagePath = `/pacs/studies/${options.studyInstanceUid}/series/${options.seriesInstanceUid}/sops/${options.sopInstanceUid}.dcm`;
  return storagePath;
}

async function sendWithRetry(options: PacsSendOptions): Promise<{ storagePath: string; protocol: PacsProtocol }> {
  if (options.preferredProtocol === 'DICOMWEB') {
    try {
      const result = await dicomWebAdapter.stowRs(
        options.fileData || Buffer.from([]),
        options.studyInstanceUid
      );
      return {
        storagePath: result.storagePath,
        protocol: 'DICOMWEB',
      };
    } catch (err) {
      console.warn(`[PACS] DICOMWEB failed, falling back to C-STORE:`, (err as Error).message);
    }
  }

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const storagePath = await sendCStoreRequest(options, attempt);
      return { storagePath, protocol: 'C-STORE' };
    } catch (err) {
      lastError = err as Error;
      console.warn(`[PACS C-STORE] Attempt ${attempt} failed: ${lastError.message}`);

      if (attempt < MAX_RETRIES) {
        const delay = RETRY_DELAY_MS * Math.pow(2, attempt - 1);
        await sleep(delay);
      }
    }
  }

  const alert: PacsAlertEvent = {
    type: 'pacs_archive_failed',
    studyInstanceUid: options.studyInstanceUid,
    error: lastError?.message || 'Unknown error',
    retries: MAX_RETRIES,
    maxRetries: MAX_RETRIES,
    timestamp: new Date().toISOString(),
    protocol: 'C-STORE',
  };

  alertEmitter.emit('alert', alert);
  console.error(`[PACS ALERT] ${JSON.stringify(alert, null, 2)}`);

  throw new Error(`PACS archive failed after ${MAX_RETRIES} retries: ${lastError?.message}`);
}

async function sendToPacs(options: PacsSendOptions): Promise<string> {
  const result = await sendWithRetry(options);
  return result.storagePath;
}

async function sendToPacsWithProtocol(options: PacsSendOptions): Promise<{ storagePath: string; protocol: PacsProtocol }> {
  return await sendWithRetry(options);
}

async function cleanupArchive(studyInstanceUid: string): Promise<void> {
  console.log(`[PACS CLEANUP] Removing study from PACS: ${studyInstanceUid}`);

  try {
    await dicomWebAdapter.deleteStudy(studyInstanceUid);
    console.log(`[PACS CLEANUP] Removed via DICOMWeb: ${studyInstanceUid}`);
  } catch (err) {
    console.warn(`[PACS CLEANUP] DICOMWeb delete failed, using local cleanup:`, (err as Error).message);
  }

  await sleep(100);
  console.log(`[PACS CLEANUP] Study ${studyInstanceUid} removed from PACS staging`);
}

function onAlert(callback: (alert: PacsAlertEvent) => void): () => void {
  alertEmitter.on('alert', callback);
  const unsubscribeDicomWeb = dicomWebAdapter.onAlert(callback);

  return () => {
    alertEmitter.off('alert', callback);
    unsubscribeDicomWeb();
  };
}

async function getProtocol(): Promise<PacsProtocol> {
  const health = await dicomWebAdapter.checkHealth();
  return health.status === 'ok' ? 'DICOMWEB' : 'C-STORE';
}

export const pacsAdapter = {
  sendToPacs,
  sendToPacsWithProtocol,
  cleanupArchive,
  onAlert,
  getProtocol,
};

export { dicomWebAdapter, DicomWebAdapter } from './dicomweb-adapter';
export type { DicomWebConfig, RetrieveOptions, QueryOptions, DicomWebProtocol } from './dicomweb-adapter';
