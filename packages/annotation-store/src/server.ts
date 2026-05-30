import express from 'express';
import cors from 'cors';
import type { WebAnnotation, ActivityProgress } from '@medimage/shared';
import { v4 as uuidv4 } from 'uuid';
import Redis from 'ioredis';
import {
  insertAnnotation,
  updateAnnotation,
  deleteAnnotation,
  getAnnotationById,
  getAnnotationsByStudy,
  getAnnotationsBySop,
} from './db/annotation-db';

const PORT = parseInt(process.env.API_PORT || '3001', 10);
const REDIS_HOST = process.env.REDIS_HOST || 'localhost';
const REDIS_PORT = parseInt(process.env.REDIS_PORT || '6379', 10);
const PROGRESS_CHANNEL = 'activity:progress';

const app = express();

app.use(cors());
app.use(express.json({ limit: '10mb' }));

type SseClient = {
  id: string;
  res: express.Response;
  workflowId?: string;
};

const sseClients = new Map<string, SseClient>();

async function setupProgressPublisher() {
  const subscriber = new Redis({ host: REDIS_HOST, port: REDIS_PORT });
  await subscriber.subscribe(PROGRESS_CHANNEL);

  subscriber.on('message', (_channel: string, message: string) => {
    try {
      const progress = JSON.parse(message) as ActivityProgress;
      broadcastProgress(progress);
    } catch (err) {
      console.warn('Failed to parse progress message:', err);
    }
  });

  console.log('[SSE] Progress publisher connected to Redis');
}

function broadcastProgress(progress: ActivityProgress) {
  sseClients.forEach((client) => {
    if (client.workflowId && client.workflowId !== progress.workflowId) {
      return;
    }
    sendSseEvent(client.res, 'progress', progress);
  });
}

function sendSseEvent(res: express.Response, event: string, data: any) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'annotation-store' });
});

app.get('/progress/stream', (req, res) => {
  const workflowId = req.query.workflowId as string | undefined;
  const clientId = uuidv4();

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });

  res.write(`event: connected\ndata: ${JSON.stringify({ clientId, workflowId })}\n\n`);

  sseClients.set(clientId, { id: clientId, res, workflowId });

  req.on('close', () => {
    sseClients.delete(clientId);
    console.log(`[SSE] Client disconnected: ${clientId}`);
  });

  console.log(`[SSE] Client connected: ${clientId}${workflowId ? ` (workflow: ${workflowId})` : ''}`);
});

app.get('/annotations/study/:studyUid', (req, res) => {
  try {
    const annotations = getAnnotationsByStudy(req.params.studyUid);
    res.json({ annotations });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/annotations/sop/:sopUid', (req, res) => {
  try {
    const annotations = getAnnotationsBySop(req.params.sopUid);
    res.json({ annotations });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.get('/annotations/:id', (req, res) => {
  try {
    const annotation = getAnnotationById(req.params.id);
    if (!annotation) {
      res.status(404).json({ error: 'Annotation not found' });
      return;
    }
    res.setHeader('ETag', annotation.etag);
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ annotation });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.post('/annotations', (req, res) => {
  try {
    const body = req.body as {
      studyInstanceUid: string;
      seriesInstanceUid: string;
      sopInstanceUid: string;
      body: { type: string; value: string; format: string; severity?: string; findingType?: string };
      target: { source: string; selector: { type: string; conformsTo: string; value: string } };
      creator: { id: string; name: string; type: string };
    };

    const now = new Date().toISOString();
    const annotation: WebAnnotation & {
      studyInstanceUid: string;
      seriesInstanceUid: string;
      sopInstanceUid: string;
    } = {
      '@context': 'http://www.w3.org/ns/anno.jsonld',
      id: uuidv4(),
      type: 'Annotation',
      body: body.body,
      target: {
        source: body.target.source,
        selector: body.target.selector,
      },
      creator: body.creator,
      created: now,
      modified: now,
      studyInstanceUid: body.studyInstanceUid,
      seriesInstanceUid: body.seriesInstanceUid,
      sopInstanceUid: body.sopInstanceUid,
    };

    const result = insertAnnotation(annotation);
    res.setHeader('ETag', result.etag);
    res.status(201).json({ annotation: result.annotation });
  } catch (err) {
    res.status(400).json({ error: String(err) });
  }
});

app.put('/annotations/:id', (req, res) => {
  try {
    const ifMatch = req.headers['if-match'];

    const result = updateAnnotation(req.params.id, req.body, ifMatch);

    if (result.notFound) {
      res.status(404).json({ error: 'Annotation not found' });
      return;
    }

    if (result.conflict) {
      res.setHeader('ETag', result.etag!);
      res.status(412).json({
        error: 'ETag mismatch: annotation has been modified by another user',
        currentAnnotation: result.annotation,
      });
      return;
    }

    res.setHeader('ETag', result.etag!);
    res.json({ annotation: result.annotation });
  } catch (err) {
    res.status(400).json({ error: String(err) });
  }
});

app.delete('/annotations/:id', (req, res) => {
  try {
    const ifMatch = req.headers['if-match'];
    const result = deleteAnnotation(req.params.id, ifMatch);

    if (result.notFound) {
      res.status(404).json({ error: 'Annotation not found' });
      return;
    }

    if (result.conflict) {
      res.setHeader('ETag', result.etag!);
      res.status(412).json({
        error: 'ETag mismatch: annotation has been modified by another user',
      });
      return;
    }

    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

export function startServer(port = PORT): void {
  setupProgressPublisher().catch((err) => {
    console.warn('[SSE] Failed to connect to Redis for progress publisher:', err.message);
  });

  app.listen(port, () => {
    console.log(`Annotation Store API server running on http://localhost:${port}`);
  });
}

if (require.main === module) {
  startServer();
}
