import { NativeConnection, Worker } from '@temporalio/worker';
import { TASK_QUEUE } from '@medimage/temporal-workflow';
import { virusScan, virusScanCompensate } from './activities/virus-scan';
import { extractMetadata, extractMetadataCompensate } from './activities/metadata-extract';
import { aiDiagnosis, aiDiagnosisCompensate } from './activities/ai-diagnosis';
import { pacsArchive, pacsArchiveCompensate } from './activities/pacs-archive';

const TEMPORAL_ADDRESS = process.env.TEMPORAL_ADDRESS || 'localhost:7233';

async function run() {
  const connection = await NativeConnection.connect({
    address: TEMPORAL_ADDRESS,
  });

  const worker = await Worker.create({
    connection,
    taskQueue: TASK_QUEUE,
    workflowsPath: require.resolve('@medimage/temporal-workflow'),
    activities: {
      virusScan,
      virusScanCompensate,
      extractMetadata,
      extractMetadataCompensate,
      aiDiagnosis,
      aiDiagnosisCompensate,
      pacsArchive,
      pacsArchiveCompensate,
    },
  });

  console.log(`Worker started, listening on task queue: ${TASK_QUEUE}`);
  await worker.run();
}

run().catch((err) => {
  console.error('Worker failed:', err);
  process.exit(1);
});
