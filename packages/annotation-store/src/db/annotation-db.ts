import type { WebAnnotation } from '@medimage/shared';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';

interface DbSchema {
  annotations: Array<WebAnnotation & {
    studyInstanceUid: string;
    seriesInstanceUid: string;
    sopInstanceUid: string;
    etag: string;
  }>;
}

const DB_PATH = process.env.ANNOTATION_DB_PATH || './data/annotations.json';

let db: DbSchema = { annotations: [] };
let initialized = false;

function ensureDbDir() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadDb() {
  if (fs.existsSync(DB_PATH)) {
    try {
      const data = fs.readFileSync(DB_PATH, 'utf-8');
      db = JSON.parse(data);
    } catch {
      db = { annotations: [] };
    }
  }
}

function saveDb() {
  ensureDbDir();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf-8');
}

function initDb() {
  if (!initialized) {
    loadDb();
    initialized = true;
  }
}

function generateETag(data: any): string {
  const hash = crypto.createHash('md5');
  hash.update(JSON.stringify(data));
  return `"${hash.digest('hex')}"`;
}

export function insertAnnotation(annotation: WebAnnotation & {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
}): { annotation: typeof annotation; etag: string } {
  initDb();
  const etag = generateETag(annotation);
  const annotationWithEtag = { ...annotation, etag };
  db.annotations.push(annotationWithEtag);
  saveDb();
  return { annotation: annotationWithEtag, etag };
}

export function updateAnnotation(
  id: string,
  annotation: Partial<WebAnnotation>,
  ifMatch?: string
): { annotation: (WebAnnotation & { etag: string }) | null; etag: string | null; conflict: boolean; notFound: boolean } {
  initDb();
  const idx = db.annotations.findIndex(a => a.id === id);
  if (idx < 0) {
    return { annotation: null, etag: null, conflict: false, notFound: true };
  }

  const existing = db.annotations[idx];

  if (ifMatch && ifMatch !== existing.etag) {
    return { annotation: existing, etag: existing.etag, conflict: true, notFound: false };
  }

  const updated = {
    ...existing,
    ...annotation,
    modified: new Date().toISOString(),
  };

  const newEtag = generateETag(updated);
  updated.etag = newEtag;

  db.annotations[idx] = updated;
  saveDb();

  return { annotation: updated, etag: newEtag, conflict: false, notFound: false };
}

export function deleteAnnotation(id: string, ifMatch?: string): { success: boolean; conflict: boolean; notFound: boolean; etag?: string } {
  initDb();
  const idx = db.annotations.findIndex(a => a.id === id);
  if (idx < 0) {
    return { success: false, conflict: false, notFound: true };
  }

  const existing = db.annotations[idx];

  if (ifMatch && ifMatch !== existing.etag) {
    return { success: false, conflict: true, notFound: false, etag: existing.etag };
  }

  const len = db.annotations.length;
  db.annotations = db.annotations.filter(a => a.id !== id);
  if (db.annotations.length !== len) {
    saveDb();
    return { success: true, conflict: false, notFound: false };
  }
  return { success: false, conflict: false, notFound: true };
}

export function getAnnotationById(id: string): (WebAnnotation & {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  etag: string;
}) | null {
  initDb();
  return db.annotations.find(a => a.id === id) || null;
}

export function getAnnotationsByStudy(studyInstanceUid: string): Array<WebAnnotation & {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  etag: string;
}> {
  initDb();
  return db.annotations
    .filter(a => a.studyInstanceUid === studyInstanceUid)
    .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
}

export function getAnnotationsBySop(sopInstanceUid: string): Array<WebAnnotation & {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  sopInstanceUid: string;
  etag: string;
}> {
  initDb();
  return db.annotations
    .filter(a => a.sopInstanceUid === sopInstanceUid)
    .sort((a, b) => new Date(b.created).getTime() - new Date(a.created).getTime());
}

