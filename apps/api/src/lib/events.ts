import { EventEmitter } from 'node:events';

export const runEvents = new EventEmitter();
runEvents.setMaxListeners(200);

export interface RunUpdateEvent {
  runId: string;
  projectId: string;
  teamId: string;
  module: string;
  status: string;
  progressCurrent: number;
  progressTotal: number;
  message?: string;
}

export function emitRunUpdate(evt: RunUpdateEvent): void {
  runEvents.emit(`run:${evt.runId}`, evt);
  runEvents.emit(`project:${evt.projectId}`, evt);
}
