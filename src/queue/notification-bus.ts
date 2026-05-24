import { Client } from 'pg';
import { EventEmitter } from 'events';
import { env } from '../config/env';
import { logger } from '../observability/logger';

export class JobNotificationBus {
  private readonly emitter = new EventEmitter();
  private client: Client | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;

  async connect(): Promise<void> {
    this.client = new Client({ connectionString: env.DATABASE_URL });

    this.client.on('notification', () => {
      this.emitter.emit('wake');
    });

    this.client.on('error', (err) => {
      logger.warn({ msg: 'notification bus client error — reconnecting', err: err.message });
      void this.scheduleReconnect();
    });

    this.client.on('end', () => {
      if (this.client) {
        void this.scheduleReconnect();
      }
    });

    await this.client.connect();
    await this.client.query('LISTEN job_created');
    logger.debug({ msg: 'notification bus connected' });
  }

  waitForWakeup(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const handler = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.emitter.off('wake', handler);
        resolve();
      }, timeoutMs);
      this.emitter.once('wake', handler);
    });
  }

  async disconnect(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.client) {
      const c = this.client;
      this.client = null;
      await c.end();
    }
    logger.debug({ msg: 'notification bus disconnected' });
  }

  private scheduleReconnect(): Promise<void> {
    if (this.reconnectTimer || !this.client) return Promise.resolve();
    return new Promise((resolve) => {
      this.reconnectTimer = setTimeout(async () => {
        this.reconnectTimer = null;
        if (this.client) {
          try {
            this.client = null;
            await this.connect();
          } catch (err) {
            logger.error({ msg: 'notification bus reconnect failed', err: (err as Error).message });
          }
        }
        resolve();
      }, 2000);
    });
  }
}
