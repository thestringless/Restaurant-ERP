import net from 'node:net';

export interface PrintTransportResult {
  delivered: boolean;
  bytesSent: number;
  transportName: string;
  preview?: string;
}

export interface PrintTransport {
  send(buffer: Buffer, target?: { host?: string; port?: number }): Promise<PrintTransportResult>;
}

export class LanTcpTransport implements PrintTransport {
  constructor(private readonly timeoutMs = 3000) {}

  send(buffer: Buffer, target?: { host?: string; port?: number }): Promise<PrintTransportResult> {
    const host = target?.host ?? '127.0.0.1';
    const port = target?.port ?? 9100;

    return new Promise((resolve, reject) => {
      const socket = new net.Socket();
      let settled = false;

      socket.setTimeout(this.timeoutMs);

      socket.connect(port, host, () => {
        socket.write(buffer, (err) => {
          if (err && !settled) {
            settled = true;
            socket.destroy();
            reject(err);
            return;
          }
          socket.end(() => {
            if (!settled) {
              settled = true;
              resolve({
                delivered: true,
                bytesSent: buffer.length,
                transportName: `tcp://${host}:${port}`,
              });
            }
          });
        });
      });

      socket.on('timeout', () => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(new Error(`Printer TCP connection timed out (${host}:${port}).`));
        }
      });

      socket.on('error', (err) => {
        if (!settled) {
          settled = true;
          socket.destroy();
          reject(err);
        }
      });
    });
  }
}

export class MockSpoolTransport implements PrintTransport {
  public readonly spooled: Array<{
    timestamp: string;
    bytesSent: number;
    target: string;
    asciiPreview: string;
  }> = [];

  async send(
    buffer: Buffer,
    target?: { host?: string; port?: number },
  ): Promise<PrintTransportResult> {
    const asciiPreview = buffer
      .toString('utf8')
      .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '')
      .trim();

    const entry = {
      timestamp: new Date().toISOString(),
      bytesSent: buffer.length,
      target: `${target?.host ?? 'mock'}:${target?.port ?? 9100}`,
      asciiPreview,
    };
    this.spooled.unshift(entry);
    if (this.spooled.length > 100) {
      this.spooled.length = 100;
    }

    return {
      delivered: true,
      bytesSent: buffer.length,
      transportName: 'mock-spool',
      preview: asciiPreview,
    };
  }
}
