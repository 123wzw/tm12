import fetch from 'node-fetch';
import { EventEmitter } from 'events';
import type { PacsSendOptions, PacsAlertEvent } from './pacs-adapter';

const DICOMWEB_BASE_URL = process.env.DICOMWEB_BASE_URL || 'http://localhost:8042/dicom-web';
const DICOMWEB_USERNAME = process.env.DICOMWEB_USERNAME || 'admin';
const DICOMWEB_PASSWORD = process.env.DICOMWEB_PASSWORD || 'admin';
const DICOMWEB_MAX_RETRIES = parseInt(process.env.DICOMWEB_MAX_RETRIES || '3', 10);
const DICOMWEB_RETRY_DELAY_MS = 2000;

export type DicomWebProtocol = 'STOW-RS' | 'WADO-RS' | 'QIDO-RS';
export type PacsProtocol = 'C-STORE' | 'DICOMWEB';

export interface DicomWebConfig {
  baseUrl: string;
  username: string;
  password: string;
  maxRetries: number;
  retryDelayMs: number;
}

export interface RetrieveOptions {
  studyInstanceUid: string;
  seriesInstanceUid?: string;
  sopInstanceUid?: string;
  frameNumber?: number;
  contentType?: string;
}

export interface QueryOptions {
  studyInstanceUid?: string;
  seriesInstanceUid?: string;
  sopInstanceUid?: string;
  patientId?: string;
  patientName?: string;
  studyDateFrom?: string;
  studyDateTo?: string;
  modality?: string;
  limit?: number;
  offset?: number;
  includeFields?: string[];
}

const alertEmitter = new EventEmitter();

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getAuthHeaders(): Record<string, string> {
  const credentials = Buffer.from(`${DICOMWEB_USERNAME}:${DICOMWEB_PASSWORD}`).toString('base64');
  return {
    'Authorization': `Basic ${credentials}`,
  };
}

async function makeDicomWebRequest(
  url: string,
  method: string,
  options: {
    headers?: Record<string, string>;
    body?: any;
    isBinary?: boolean;
  } = {}
): Promise<any> {
  const headers: Record<string, string> = {
    ...getAuthHeaders(),
    ...options.headers,
  };

  const config: any = {
    method,
    headers,
    timeout: 60000,
  };

  if (options.body) {
    config.body = options.body;
  }

  const response = await fetch(url, config);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`DICOMWeb ${method} ${url} failed: ${response.status} ${errorText}`);
  }

  if (options.isBinary) {
    return await response.buffer();
  }

  const contentType = response.headers.get('content-type');
  if (contentType?.includes('application/json') || contentType?.includes('application/dicom+json')) {
    return await response.json();
  }

  return await response.text();
}

export class DicomWebAdapter {
  private config: DicomWebConfig;
  private alertEmitter: EventEmitter;

  constructor(config?: Partial<DicomWebConfig>) {
    this.config = {
      baseUrl: config?.baseUrl || DICOMWEB_BASE_URL,
      username: config?.username || DICOMWEB_USERNAME,
      password: config?.password || DICOMWEB_PASSWORD,
      maxRetries: config?.maxRetries || DICOMWEB_MAX_RETRIES,
      retryDelayMs: config?.retryDelayMs || DICOMWEB_RETRY_DELAY_MS,
    };
    this.alertEmitter = alertEmitter;
  }

  getConfig(): DicomWebConfig {
    return { ...this.config };
  }

  async stowRs(
    fileData: Buffer | ArrayBuffer,
    studyInstanceUid: string,
    contentType: string = 'application/dicom'
  ): Promise<{ status: string; message: string; storagePath: string }> {
    const url = `${this.config.baseUrl}/studies`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= this.config.maxRetries; attempt++) {
      try {
        console.log(`[DICOMWeb STOW-RS Attempt ${attempt}] Study: ${studyInstanceUid}`);

        const boundary = `----dicomweb-boundary-${Date.now()}`;
        const multipartBody = Buffer.concat([
          Buffer.from(`--${boundary}\r\n`),
          Buffer.from(`Content-Type: ${contentType}\r\n`),
          Buffer.from('Content-Location: /studies/' + studyInstanceUid + '\r\n'),
          Buffer.from('\r\n'),
          Buffer.from(fileData as Buffer),
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]);

        await makeDicomWebRequest(url, 'POST', {
          headers: {
            'Content-Type': `multipart/related; type="${contentType}"; boundary=${boundary}`,
            'Accept': 'application/json',
          },
          body: multipartBody,
        });

        const storagePath = `/dicom-web/studies/${studyInstanceUid}`;
        return {
          status: 'success',
          message: 'STOW-RS transfer complete',
          storagePath,
        };
      } catch (err) {
        lastError = err as Error;
        console.warn(`[DICOMWeb STOW-RS] Attempt ${attempt} failed: ${lastError.message}`);

        if (attempt < this.config.maxRetries) {
          const delay = this.config.retryDelayMs * Math.pow(2, attempt - 1);
          await sleep(delay);
        }
      }
    }

    const alert: PacsAlertEvent = {
    type: 'pacs_archive_failed',
    studyInstanceUid: studyInstanceUid,
    error: lastError?.message || 'Unknown error',
    retries: this.config.maxRetries,
    maxRetries: this.config.maxRetries,
    timestamp: new Date().toISOString(),
    protocol: 'DICOMWEB',
  };

    this.alertEmitter.emit('alert', alert);
    console.error(`[DICOMWeb ALERT] ${JSON.stringify(alert, null, 2)}`);

    throw new Error(`STOW-RS failed after ${this.config.maxRetries} retries: ${lastError?.message}`);
  }

  async wadoRsRetrieve(options: RetrieveOptions): Promise<Buffer> {
    let url = `${this.config.baseUrl}/studies/${options.studyInstanceUid}`;

    if (options.seriesInstanceUid) {
      url += `/series/${options.seriesInstanceUid}`;
      if (options.sopInstanceUid) {
        url += `/instances/${options.sopInstanceUid}`;
        if (options.frameNumber !== undefined) {
          url += `/frames/${options.frameNumber}`;
        }
      }
    }

    console.log(`[DICOMWeb WADO-RS] Retrieving: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': options.contentType || 'application/dicom',
      },
      isBinary: true,
    });
  }

  async wadoRsRetrieveMetadata(options: RetrieveOptions): Promise<any[]> {
    let url = `${this.config.baseUrl}/studies/${options.studyInstanceUid}`;

    if (options.seriesInstanceUid) {
      url += `/series/${options.seriesInstanceUid}`;
      if (options.sopInstanceUid) {
        url += `/instances/${options.sopInstanceUid}`;
      }
    }

    url += '/metadata';

    console.log(`[DICOMWeb WADO-RS] Retrieving metadata: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': 'application/dicom+json',
      },
    });
  }

  async wadoRsRetrieveRendered(options: RetrieveOptions): Promise<Buffer> {
    let url = `${this.config.baseUrl}/studies/${options.studyInstanceUid}`;

    if (options.seriesInstanceUid) {
      url += `/series/${options.seriesInstanceUid}`;
      if (options.sopInstanceUid) {
        url += `/instances/${options.sopInstanceUid}`;
        if (options.frameNumber !== undefined) {
          url += `/frames/${options.frameNumber}`;
        }
      }
    }

    url += '/rendered';

    console.log(`[DICOMWeb WADO-RS] Retrieving rendered: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': options.contentType || 'image/jpeg',
      },
      isBinary: true,
    });
  }

  async qidoRsSearchStudies(options: QueryOptions): Promise<any[]> {
    const params = new URLSearchParams();

    if (options.patientId) params.append('PatientID', options.patientId);
    if (options.patientName) params.append('PatientName', options.patientName);
    if (options.studyDateFrom) params.append('StudyDate', `${options.studyDateFrom}-`);
    if (options.studyDateTo) params.append('StudyDate', `-${options.studyDateTo}`);
    if (options.modality) params.append('ModalitiesInStudy', options.modality);
    if (options.studyInstanceUid) params.append('StudyInstanceUID', options.studyInstanceUid);
    if (options.limit) params.append('limit', String(options.limit));
    if (options.offset) params.append('offset', String(options.offset));
    if (options.includeFields) {
      options.includeFields.forEach(field => params.append('includefield', field));
    }

    const url = `${this.config.baseUrl}/studies?${params.toString()}`;
    console.log(`[DICOMWeb QIDO-RS] Search studies: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': 'application/dicom+json',
      },
    });
  }

  async qidoRsSearchSeries(options: QueryOptions): Promise<any[]> {
    if (!options.studyInstanceUid) {
      throw new Error('studyInstanceUid is required for series search');
    }

    const params = new URLSearchParams();

    if (options.seriesInstanceUid) params.append('SeriesInstanceUID', options.seriesInstanceUid);
    if (options.modality) params.append('Modality', options.modality);
    if (options.limit) params.append('limit', String(options.limit));
    if (options.offset) params.append('offset', String(options.offset));
    if (options.includeFields) {
      options.includeFields.forEach(field => params.append('includefield', field));
    }

    const url = `${this.config.baseUrl}/studies/${options.studyInstanceUid}/series?${params.toString()}`;
    console.log(`[DICOMWeb QIDO-RS] Search series: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': 'application/dicom+json',
      },
    });
  }

  async qidoRsSearchInstances(options: QueryOptions): Promise<any[]> {
    if (!options.studyInstanceUid || !options.seriesInstanceUid) {
      throw new Error('studyInstanceUid and seriesInstanceUid are required for instance search');
    }

    const params = new URLSearchParams();

    if (options.sopInstanceUid) params.append('SOPInstanceUID', options.sopInstanceUid);
    if (options.limit) params.append('limit', String(options.limit));
    if (options.offset) params.append('offset', String(options.offset));
    if (options.includeFields) {
      options.includeFields.forEach(field => params.append('includefield', field));
    }

    const url = `${this.config.baseUrl}/studies/${options.studyInstanceUid}/series/${options.seriesInstanceUid}/instances?${params.toString()}`;
    console.log(`[DICOMWeb QIDO-RS] Search instances: ${url}`);

    return await makeDicomWebRequest(url, 'GET', {
      headers: {
        'Accept': 'application/dicom+json',
      },
    });
  }

  async deleteStudy(studyInstanceUid: string): Promise<void> {
    const url = `${this.config.baseUrl}/studies/${studyInstanceUid}`;
    console.log(`[DICOMWeb DELETE] Study: ${studyInstanceUid}`);

    await makeDicomWebRequest(url, 'DELETE');
  }

  async checkHealth(): Promise<{ status: string; baseUrl: string; responseTimeMs: number }> {
    const startTime = Date.now();
    try {
      await this.qidoRsSearchStudies({ limit: 1 });
      return {
        status: 'ok',
        baseUrl: this.config.baseUrl,
        responseTimeMs: Date.now() - startTime,
      };
    } catch (err) {
      return {
        status: 'error',
        baseUrl: this.config.baseUrl,
        responseTimeMs: Date.now() - startTime,
      };
    }
  }

  async sendToPacsWithAutoDetect(
    options: PacsSendOptions & { fileData?: Buffer | ArrayBuffer }
  ): Promise<{ protocol: PacsProtocol; storagePath: string }> {
    const health = await this.checkHealth();

    if (health.status === 'ok') {
      console.log(`[DICOMWeb] DICOMWeb endpoint available, using STOW-RS`);
      const result = await this.stowRs(
        options.fileData || Buffer.from([]),
        options.studyInstanceUid
      );
      return {
        protocol: 'DICOMWEB',
        storagePath: result.storagePath,
      };
    }

    console.log(`[DICOMWeb] DICOMWeb unavailable, falling back to C-STORE`);
    const { pacsAdapter } = await import('./pacs-adapter');
    const storagePath = await pacsAdapter.sendToPacs(options);
    return {
      protocol: 'C-STORE',
      storagePath,
    };
  }

  onAlert(callback: (alert: PacsAlertEvent) => void): () => void {
    this.alertEmitter.on('alert', callback);
    return () => this.alertEmitter.off('alert', callback);
  }
}

export const dicomWebAdapter = new DicomWebAdapter();

export async function sendViaDicomWeb(
  options: PacsSendOptions & { fileData?: Buffer | ArrayBuffer }
): Promise<string> {
  const result = await dicomWebAdapter.sendToPacsWithAutoDetect(options);
  return result.storagePath;
}

export async function detectAvailableProtocol(): Promise<PacsProtocol> {
  const health = await dicomWebAdapter.checkHealth();
  return health.status === 'ok' ? 'DICOMWEB' : 'C-STORE';
}

export async function cleanupArchiveDicomWeb(studyInstanceUid: string): Promise<void> {
  try {
    await dicomWebAdapter.deleteStudy(studyInstanceUid);
  } catch (err) {
    console.warn(`[DICOMWeb] Failed to delete study ${studyInstanceUid}:`, err);
  }
}
