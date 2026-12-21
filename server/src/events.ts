import { EventEmitter } from 'node:events';

/**
 * In-process event bus. Everything a client may receive is published here as
 * `bus.emit('match', matchId, message)`. The WebSocket hub (day 3) subscribes to it,
 * and later Redis pub/sub bridges it across instances.
 */
export type MatchMessage = { type: string } & object;

export class MatchBus extends EventEmitter {
  publish<T extends MatchMessage>(matchId: string, msg: T) { this.emit('match', matchId, msg); }
}
