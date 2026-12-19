import { WebSocket } from 'ws';
import { db } from '../db.js';

export class ClientManager {
  static clients = new Map();
  static socketToPcId = new Map();
  static deskIssues = new Map();
  static deskIssue(id) {
    const entry=this.deskIssues.get(id);
    if(entry && Date.now()-entry.at<180000) return entry.code;
    this.deskIssues.delete(id);
    return null;
  }
  static reportDesk(id,code) {
    if (!id) return;
    if (['CONFLICT','RESTORED','BACKUP_FAILED','IP_CHANGED'].includes(code))
      this.deskIssues.set(id,{code,at:Date.now()});
    else this.deskIssues.delete(id);
  }

  static registerClient(socket, pcId, pcNumber, macAddress, ipAddress, name = null) {
    const previousPc=this.socketToPcId.get(socket);
    if(previousPc && previousPc!==pcId)this.unregisterClient(socket);
    if (this.clients.has(pcId) && this.clients.get(pcId).socket!==socket) {
      const old = this.clients.get(pcId);
      this.socketToPcId.delete(old.socket);
      try { old.socket.terminate(); } catch {}
    }

    const client = {
      socket,
      pcId,
      pcNumber,
      name: name || `PC-${String(pcNumber).padStart(2, '0')}`,
      macAddress,
      ipAddress,
      lastHeartbeat: Date.now(),
      isAlive: true,
      agentVersion: null,
      updateStatus: 'IDLE',
    };

    this.clients.set(pcId, client);
    this.socketToPcId.set(socket, pcId);

    // Agar kompyuterda avvaldan faol seans mavjud bo'lsa
    const activeSes = db.prepare("SELECT s.*, t.name as tariff_name FROM sessions s LEFT JOIN tariffs t ON s.tariff_id = t.id WHERE s.computer_id = ? AND s.status = 'ACTIVE'").get(pcId);

    if (activeSes) {
      this.updateComputerOnlineStatus(pcId, 'OCCUPIED');
      // The handshake sends the complete session once, after license verification.
      console.log(`🔌 [ClientManager] ${client.name} (ID: ${pcId}) yoqildi va faol seansi (${activeSes.id}) avtomatik uzatildi.`);
      this.broadcast('WORKSTATION_UPDATED', { id: pcId, status: 'OCCUPIED', is_online: 1, isOnline: true });
      this.broadcast('ADMIN_DATA_UPDATED', { pcId, status: 'OCCUPIED' });
    } else {
      this.updateComputerOnlineStatus(pcId, 'ONLINE');
      console.log(`🔌 [ClientManager] ${client.name} (ID: ${pcId}, IP: ${ipAddress}) ONLINE bo'ldi.`);
      this.broadcast('WORKSTATION_UPDATED', { id: pcId, status: 'AVAILABLE', is_online: 1, isOnline: true });
      this.broadcast('ADMIN_DATA_UPDATED', { pcId, status: 'ONLINE' });
    }
    return client;
  }

  static unregisterClient(socket) {
    const pcId = this.socketToPcId.get(socket);
    if (!pcId) return;

    const client = this.clients.get(pcId);
    this.socketToPcId.delete(socket);
    if (client?.socket !== socket) return;
    this.clients.delete(pcId);

    if (client) {
      console.warn(`❌ [ClientManager] ${client.name} (ID: ${pcId}) aloqasi uzildi.`);
      this.updateComputerOnlineStatus(pcId, 'OFFLINE');
      this.broadcast('WORKSTATION_UPDATED', { id: pcId, status: 'OFFLINE', is_online: 0, isOnline: false });
      this.broadcast('ADMIN_DATA_UPDATED', { pcId, status: 'OFFLINE' });
    }
  }

  static getClientBySocket(socket) {
    const pcId = this.socketToPcId.get(socket);
    return pcId ? this.clients.get(pcId) : undefined;
  }

  static getClientByPcId(pcId) {
    return this.findClient(pcId);
  }

  static findClient(target) {
    if (!target) return undefined;
    if (this.clients.has(target)) return this.clients.get(target);

    const targetStr = String(target).trim();
    // Internal IDs such as pc_1_2 must never fall through to PC-12.
    if (/^pc_/i.test(targetStr)) return undefined;
    const digits = /^(?:PC[- ]?)?(\d+)$/i.exec(targetStr)?.[1];

    for (const client of this.clients.values()) {
      if (client.pcId === targetStr || 
          client.name === targetStr || 
          String(client.pcNumber) === targetStr ||
          (digits && String(client.pcNumber) === String(parseInt(digits, 10))) ||
          `PC-${String(client.pcNumber).padStart(2, '0')}`.toUpperCase() === targetStr.toUpperCase()) {
        return client;
      }
    }
    return undefined;
  }

  static isConnected(target) {
    return this.findClient(target)?.socket?.readyState === WebSocket.OPEN;
  }

  static getAllClients() {
    return Array.from(this.clients.values());
  }

  static recordHeartbeat(pcId) {
    const client = this.findClient(pcId);
    if (client) {
      client.lastHeartbeat = Date.now();
      client.isAlive = true;
    }
  }

  static send(target, event, payload) {
    const client = this.findClient(target);
    if (!client || client.socket.readyState !== WebSocket.OPEN) {
      console.warn(`⚠️ [ClientManager] Client '${target}' topilmadi yoki aloqa ochiq emas (Ulanganlar soni: ${this.clients.size})`);
      return false;
    }

    const payloadObj = (payload && typeof payload === 'object') ? payload : { value: payload };

    // Format with type, event, and root fields + payload for maximum protocol compatibility
    const message = {
      type: event,
      event,
      ...payloadObj,
      payload: payloadObj,
      timestamp: Date.now(),
    };

    try {
      client.socket.send(JSON.stringify(message));
      if (event === 'POWER_COMMAND' && ['LOCK','UNLOCK'].includes(payloadObj.command)) client.manualLock = payloadObj.command === 'LOCK';
      if (event === 'LOCK_SCREEN' || event === 'EMERGENCY_LOCKDOWN') client.manualLock = true;
      if (event === 'START_SESSION') client.manualLock = false;
      if (event !== 'BOOKING_STATE') console.log(`📨 [ClientManager] '${event}' buyrug'i ${client.name} (${client.ipAddress}) ga yuborildi.`);
      return true;
    } catch (err) {
      console.warn(`[ClientManager] Xabar yuborishda xatolik (${client.name}):`, err.message);
      return false;
    }
  }

  static broadcast(event, payload) {
    const payloadObj = (payload && typeof payload === 'object') ? payload : { value: payload };
    const message = {
      type: event,
      event,
      ...payloadObj,
      payload: payloadObj,
      timestamp: Date.now(),
    };

    const raw = JSON.stringify(message);

    if (this.wss && this.wss.clients) {
      for (const socket of this.wss.clients) {
        if (socket.readyState === WebSocket.OPEN) {
          try { socket.send(raw); } catch {}
        }
      }
    } else {
      for (const client of this.clients.values()) {
        if (client.socket.readyState === WebSocket.OPEN) {
          try { client.socket.send(raw); } catch {}
        }
      }
    }
  }

  static updateComputerOnlineStatus(pcId, status) {
    if (status === 'LOCKED' || status === 'AVAILABLE' || status === 'ONLINE') {
      const activeSes = db.prepare("SELECT id FROM sessions WHERE computer_id = ? AND status = 'ACTIVE'").get(pcId);
      if (activeSes) {
        status = 'OCCUPIED';
      }
    }
    try {
      db.prepare(`
        UPDATE computers 
        SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(status, pcId);
    } catch (err) {
      console.warn(`[ClientManager.updateComputerOnlineStatus] xato:`, err.message);
    }
  }
}
