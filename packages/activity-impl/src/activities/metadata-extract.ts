import type { DicomUploadInput, DicomMetadata } from '@medimage/shared';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  checkIdempotencyResult,
  releaseIdempotencyKey,
} from '../idempotency/redis-dedup';
import fs from 'fs';
import path from 'path';

function parseDicomTags(buffer: Buffer): Partial<DicomMetadata> {
  const tags: Record<string, string> = {};
  let offset = 132;

  while (offset < buffer.length - 8) {
    const group = buffer.readUInt16LE(offset);
    const element = buffer.readUInt16LE(offset + 2);
    const tag = `(${group.toString(16).padStart(4, '0')},${element.toString(16).padStart(4, '0')})`;
    offset += 4;

    let length: number;
    if (group === 0xfffe) {
      length = buffer.readInt32LE(offset);
      offset += 4;
      if (length === -1) continue;
      offset += length;
      continue;
    }

    const vr = buffer.toString('ascii', offset, offset + 2);
    offset += 2;

    if (vr === 'OB' || vr === 'OW' || vr === 'SQ' || vr === 'UN') {
      offset += 2;
      length = buffer.readInt32LE(offset);
      offset += 4;
    } else {
      length = buffer.readUInt16LE(offset);
      offset += 2;
    }

    if (length > 0 && length < 1024 && offset + length <= buffer.length) {
      try {
        tags[tag] = buffer.toString('utf8', offset, offset + length).replace(/\0/g, '').trim();
      } catch {
        tags[tag] = '';
      }
    }

    offset += length;
  }

  return {
    patientId: tags['(0010,0020)'] || '',
    patientName: tags['(0010,0010)'] || '',
    patientBirthDate: tags['(0010,0030)'] || '',
    studyDate: tags['(0008,0020)'] || '',
    studyDescription: tags['(0008,1030)'] || '',
    modality: tags['(0008,0060)'] || '',
    manufacturer: tags['(0008,0070)'] || '',
    rows: tags['(0028,0010)'] ? parseInt(tags['(0028,0010)'], 10) : 0,
    columns: tags['(0028,0011)'] ? parseInt(tags['(0028,0011)'], 10) : 0,
    bitsAllocated: tags['(0028,0100)'] ? parseInt(tags['(0028,0100)'], 10) : 16,
  };
}

export async function extractMetadata(input: DicomUploadInput): Promise<DicomMetadata> {
  const activityType = 'extractMetadata';
  const existingResult = await checkIdempotencyResult(activityType, input);
  if (existingResult) {
    return JSON.parse(existingResult);
  }

  const acquired = await acquireIdempotencyKey(activityType, input);
  if (!acquired) {
    const retryResult = await checkIdempotencyResult(activityType, input);
    if (retryResult) return JSON.parse(retryResult);
    throw new Error('Concurrent execution detected for extractMetadata');
  }

  try {
    const filePath = input.fileStorageKey;
    const buffer = fs.readFileSync(filePath);
    const partial = parseDicomTags(buffer);

    const metadata: DicomMetadata = {
      patientId: partial.patientId || 'UNKNOWN',
      patientName: partial.patientName || 'UNKNOWN',
      patientBirthDate: partial.patientBirthDate || '',
      studyDate: partial.studyDate || '',
      studyDescription: partial.studyDescription || '',
      modality: partial.modality || 'OT',
      manufacturer: partial.manufacturer || '',
      sliceThickness: partial.sliceThickness ?? null,
      pixelSpacing: partial.pixelSpacing ?? null,
      rows: partial.rows || 512,
      columns: partial.columns || 512,
      bitsAllocated: partial.bitsAllocated || 16,
      windowCenter: partial.windowCenter ?? null,
      windowWidth: partial.windowWidth ?? null,
    };

    await completeIdempotencyKey(activityType, input, JSON.stringify(metadata));
    return metadata;
  } catch (err) {
    await releaseIdempotencyKey(activityType, input);
    throw err;
  }
}

export async function extractMetadataCompensate(input: DicomUploadInput): Promise<void> {
  console.log(`[COMPENSATE] extractMetadata: resetting status to "pending" for ${input.studyInstanceUid}`);
  const redis = (await import('../idempotency/redis-dedup')).getRedis();
  await redis.set(`study:status:${input.studyInstanceUid}`, 'pending', 'EX', 86400);
}
