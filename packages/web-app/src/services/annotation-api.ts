import type { WebAnnotation } from '@medimage/shared';

const API_BASE = '/api/annotations';

export interface AnnotationWithEtag {
  annotation: WebAnnotation;
  etag: string;
}

export interface CreateAnnotationRequest {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  body: {
    type: string;
    value: string;
    format: string;
    severity?: string;
    findingType?: string;
  };
  target: {
    source: string;
    selector: {
      type: string;
      conformsTo: string;
      value: string;
    };
  };
  creator: {
    id: string;
    name: string;
    type: string;
  };
}

export interface UpdateAnnotationOptions {
  etag?: string;
}

export async function getAnnotationsByStudy(studyUid: string): Promise<WebAnnotation[]> {
  const res = await fetch(`${API_BASE}/study/${studyUid}`);
  if (!res.ok) throw new Error('Failed to fetch annotations');
  const data = await res.json();
  return data.annotations || [];
}

export async function getAnnotationsBySop(sopUid: string): Promise<WebAnnotation[]> {
  const res = await fetch(`${API_BASE}/sop/${sopUid}`);
  if (!res.ok) throw new Error('Failed to fetch annotations');
  const data = await res.json();
  return data.annotations || [];
}

export async function getAnnotationById(id: string): Promise<AnnotationWithEtag | null> {
  const res = await fetch(`${API_BASE}/${id}`);
  if (!res.ok) return null;
  const etag = res.headers.get('ETag') || '';
  const data = await res.json();
  return { annotation: data.annotation, etag };
}

export async function createAnnotation(req: CreateAnnotationRequest): Promise<AnnotationWithEtag> {
  const res = await fetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new Error('Failed to create annotation');
  const etag = res.headers.get('ETag') || '';
  const data = await res.json();
  return { annotation: data.annotation, etag };
}

export async function updateAnnotation(
  id: string,
  updates: Partial<WebAnnotation>,
  options: UpdateAnnotationOptions = {}
): Promise<AnnotationWithEtag> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.etag) {
    headers['If-Match'] = options.etag;
  }

  const res = await fetch(`${API_BASE}/${id}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(updates),
  });

  if (res.status === 412) {
    const errorData = await res.json();
    const conflictError = new Error('Annotation conflict: modified by another user') as Error & {
      conflict: boolean;
      currentAnnotation?: WebAnnotation;
    };
    conflictError.conflict = true;
    conflictError.currentAnnotation = errorData.currentAnnotation;
    throw conflictError;
  }

  if (!res.ok) {
    throw new Error('Failed to update annotation');
  }

  const etag = res.headers.get('ETag') || '';
  const data = await res.json();
  return { annotation: data.annotation, etag };
}

export async function deleteAnnotation(id: string, options: UpdateAnnotationOptions = {}): Promise<boolean> {
  const headers: Record<string, string> = {};
  if (options.etag) {
    headers['If-Match'] = options.etag;
  }

  const res = await fetch(`${API_BASE}/${id}`, {
    method: 'DELETE',
    headers,
  });

  if (res.status === 412) {
    const conflictError = new Error('Annotation conflict: modified by another user') as Error & {
      conflict: boolean;
    };
    conflictError.conflict = true;
    throw conflictError;
  }

  return res.ok;
}
