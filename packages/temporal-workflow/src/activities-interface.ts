import type { DicomUploadInput, VirusScanResult, DicomMetadata, AiDiagnosisResult, PacsArchiveResult, CompensationStrategy, SagaStep } from '@medimage/shared';

export interface DicomSagaActivities {
  virusScan(input: DicomUploadInput): Promise<VirusScanResult>;
  virusScanCompensate(input: DicomUploadInput): Promise<void>;
  extractMetadata(input: DicomUploadInput): Promise<DicomMetadata>;
  extractMetadataCompensate(input: DicomUploadInput): Promise<void>;
  aiDiagnosis(input: DicomUploadInput): Promise<AiDiagnosisResult>;
  aiDiagnosisCompensate(input: DicomUploadInput): Promise<void>;
  pacsArchive(input: DicomUploadInput): Promise<PacsArchiveResult>;
  pacsArchiveCompensate(input: DicomUploadInput): Promise<void>;
  getCompensationStrategies(facilityId: string): Promise<Record<string, CompensationStrategy>>;
}

export const TASK_QUEUE = 'dicom-saga';
