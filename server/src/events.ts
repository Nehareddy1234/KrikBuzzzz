import { EventEmitter } from 'node:events';

export type MatchMessage = { type: string } & object;

/** Carries messages to every instance (Redis pub/sub). Each instance then emits them as 'fanout'. */
export interface FanoutTransport { publish(matchId: string, msg: MatchMessage): void }

/**
 * Event bus with two audiences:
 * - 'match'  : local services on the instance that produced the event (scoring, commentary,
 *              summaries). They run once, where the event happened, never once per instance.
 * - 'fanout' : the WebSocket hub. Single instance: emitted directly. With Redis: every instance,
 *              the producer included, receives it from the Redis subscription, so all fans everywhere get it.
 */
export class MatchBus extends EventEmitter {
  private transport: FanoutTransport | null = null;

  useTransport(t: FanoutTransport) { this.transport = t; }

  publish<T extends MatchMessage>(matchId: string, msg: T) {
    this.emit('match', matchId, msg);
    if (this.transport) this.transport.publish(matchId, msg);
    else this.emit('fanout', matchId, msg);
  }
}
