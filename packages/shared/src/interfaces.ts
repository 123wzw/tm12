export interface DicomUploadInput {
  fileStorageKey: string;
  fileName: string;
  fileSize: number;
  uploadedBy: string;
  facilityId: string;
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
}

export interface VirusScanResult {
  scanId: string;
  isClean: boolean;
  threatName: string | null;
  scanDurationMs: number;
}

export interface DicomMetadata {
  patientId: string;
  patientName: string;
  patientBirthDate: string;
  studyDate: string;
  studyDescription: string;
  modality: string;
  manufacturer: string;
  sliceThickness: number | null;
  pixelSpacing: [number, number] | null;
  rows: number;
  columns: number;
  bitsAllocated: number;
  windowCenter: number | null;
  windowWidth: number | null;
}

export interface AiDiagnosisResult {
  inferenceId: string;
  findings: AiFinding[];
  overallConfidence: number;
  requiresManualReview: boolean;
  modelVersion: string;
  inferenceDurationMs: number;
}

export interface AiFinding {
  findingType: string;
  confidence: number;
  region: { x: number; y: number; width: number; height: number };
  description: string;
  severity: 'normal' | 'low' | 'medium' | 'high' | 'critical';
}

export interface PacsArchiveResult {
  archiveId: string;
  pacsAeTitle: string;
  storagePath: string;
  archivedAt: string;
}

export type SagaStep = 'virus_scan' | 'metadata_extract' | 'ai_diagnosis' | 'pacs_archive';

export interface SagaState {
  currentStep: SagaStep;
  completedSteps: SagaStep[];
  virusScanResult: VirusScanResult | null;
  metadata: DicomMetadata | null;
  aiResult: AiDiagnosisResult | null;
  pacsResult: PacsArchiveResult | null;
  status: 'running' | 'completed' | 'compensating' | 'failed';
  error: string | null;
}

export interface WebAnnotation {
  "@context": string;
  id: string;
  type: string;
  body: AnnotationBody;
  target: AnnotationTarget;
  creator: AnnotationCreator;
  created: string;
  modified: string;
}

export interface AnnotationBody {
  type: string;
  value: string;
  format: string;
  severity?: string;
  findingType?: string;
}

export interface AnnotationTarget {
  source: string;
  selector: W3cSelector;
}

export interface W3cSelector {
  type: string;
  conformsTo: string;
  value: string;
}

export interface AnnotationCreator {
  id: string;
  name: string;
  type: string;
}

export interface WorkflowEvent {
  step: SagaStep;
  status: 'started' | 'completed' | 'failed' | 'compensating' | 'compensated';
  timestamp: string;
  details: string | null;
}

export interface WorkflowStatus {
  workflowId: string;
  runId: string;
  sagaState: SagaState;
  events: WorkflowEvent[];
  startedAt: string;
  updatedAt: string;
}

export interface ActivityProgress {
  workflowId: string;
  runId: string;
  activityId: string;
  activityType: SagaStep;
  progress: number;
  total: number;
  currentItem: string | null;
  message: string | null;
  timestamp: string;
}

export interface CompensationStrategy {
  id: string;
  facilityId: string;
  activityType: SagaStep;
  strategyType: 'retry' | 'compensate' | 'manual_review' | 'skip';
  maxRetries: number;
  retryDelayMs: number;
  isEnabled: boolean;
  priority: number;
  createdAt: string;
  updatedAt: string;
}

export interface DicomSeries {
  seriesInstanceUid: string;
  seriesNumber: number;
  seriesDescription: string;
  modality: string;
  numberOfInstances: number;
  windowCenter: number;
  windowWidth: number;
  defaultWindowCenter: number;
  defaultWindowWidth: number;
  isDerived: boolean;
}
