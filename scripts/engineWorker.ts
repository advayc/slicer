import { Worker } from 'node:worker_threads'
import {
  EngineConnection,
  nodeWorkerTransport,
  type NodeMessageEndpoint,
} from '@muon3d/slicer-engine-protocol'

export function connectNodeWorker(worker: Worker) {
  // The protocol's off() listener type is narrower than Node's, though the runtime API matches.
  return new EngineConnection(nodeWorkerTransport(worker as unknown as NodeMessageEndpoint))
}
