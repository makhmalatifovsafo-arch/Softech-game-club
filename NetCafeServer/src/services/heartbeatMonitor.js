import { ClientManager } from './clientManager.js';

export class HeartbeatMonitor {
  static timer = null;
  static TIMEOUT_MS = 15000;
  static CHECK_INTERVAL_MS = 5000;

  static start() {
    if (this.timer) return;

    let lastTick = performance.now();
    let deferred = false;
    this.timer = setInterval(() => {
      const now = performance.now();
      const stalled = now - lastTick >= this.TIMEOUT_MS - this.CHECK_INTERVAL_MS;
      lastTick = now;
      // Give queued heartbeats one turn after a long server pause. Never skip twice.
      if (stalled && !deferred) { deferred = true; return; }
      deferred = false;
      this.checkDeadConnections();
    }, this.CHECK_INTERVAL_MS);

    console.log(`💓 [HeartbeatMonitor] Ishga tushirildi (Check: ${this.CHECK_INTERVAL_MS / 1000}s, Timeout: ${this.TIMEOUT_MS / 1000}s).`);
  }

  static stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  static checkDeadConnections() {
    const now = Date.now();
    const clients = ClientManager.getAllClients();

    for (const client of clients) {
      const elapsed = now - client.lastHeartbeat;

      if (elapsed > this.TIMEOUT_MS) {
        console.warn(
          `⚠️ [HeartbeatMonitor] PC #${client.pcNumber} (${client.pcId}) dan ${Math.round(elapsed / 1000)}s signal yo'q! OFFLINE deb belgilandi.`
        );

        try {
          client.socket.terminate();
        } catch {}
        ClientManager.unregisterClient(client.socket);
      }
    }
  }
}
