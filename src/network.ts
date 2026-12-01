import Peer, { type DataConnection } from 'peerjs';
import type { Direction, GameState } from './types.ts';

export type NetMessage =
  | { readonly type: 'state'; readonly state: GameState }
  | { readonly type: 'dir'; readonly dir: Direction }
  | { readonly type: 'phase' };

export type NetRole = 'none' | 'host' | 'guest';

export interface NetworkCallbacks {
  onStatus: (statusText: string, connected: boolean) => void;
  onRemoteInput: (msg: { type: 'dir'; dir: Direction } | { type: 'phase' }) => void;
  onRemoteState: (state: GameState) => void;
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)] ?? 'X';
  }
  return `cs-${code}`;
}

/**
 * Lightweight WebRTC peer-to-peer room manager using PeerJS (zero backend required).
 */
export class RoomNetwork {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private role: NetRole = 'none';
  private roomId = '';
  private readonly callbacks: NetworkCallbacks;

  constructor(callbacks: NetworkCallbacks) {
    this.callbacks = callbacks;
  }

  getRole(): NetRole {
    return this.role;
  }

  getRoomId(): string {
    return this.roomId;
  }

  hostRoom(): string {
    this.disconnect();
    this.role = 'host';
    this.roomId = generateRoomCode();
    this.callbacks.onStatus(`Hosting ${this.roomId} — waiting for player...`, false);

    const peer = new Peer(this.roomId);
    this.peer = peer;

    peer.on('open', (id) => {
      this.roomId = id;
      this.callbacks.onStatus(`Room ${id} ready — share link to join`, false);
    });

    peer.on('connection', (conn) => {
      this.conn = conn;
      this.wireConnection(conn);
    });

    peer.on('error', (err) => {
      this.callbacks.onStatus(`Network error: ${err.message}`, false);
    });

    return this.roomId;
  }

  joinRoom(targetRoomId: string): void {
    this.disconnect();
    const trimmed = targetRoomId.trim();
    if (!trimmed) return;

    this.role = 'guest';
    this.roomId = trimmed;
    this.callbacks.onStatus(`Connecting to ${trimmed}...`, false);

    const peer = new Peer();
    this.peer = peer;

    peer.on('open', () => {
      const conn = peer.connect(trimmed, { reliable: true });
      this.conn = conn;
      this.wireConnection(conn);
    });

    peer.on('error', (err) => {
      this.callbacks.onStatus(`Join error: ${err.message}`, false);
    });
  }

  private wireConnection(conn: DataConnection): void {
    conn.on('open', () => {
      this.callbacks.onStatus(
        this.role === 'host'
          ? `Player 2 connected to ${this.roomId}!`
          : `Connected to ${this.roomId}!`,
        true,
      );
    });

    conn.on('data', (raw) => {
      const msg = raw as NetMessage;
      if (msg.type === 'state') {
        this.callbacks.onRemoteState(msg.state);
      } else if (msg.type === 'dir' || msg.type === 'phase') {
        this.callbacks.onRemoteInput(msg);
      }
    });

    conn.on('close', () => {
      this.callbacks.onStatus('Peer disconnected.', false);
    });
  }

  sendState(state: GameState): void {
    if (this.role === 'host' && this.conn?.open) {
      this.conn.send({ type: 'state', state } satisfies NetMessage);
    }
  }

  sendInput(msg: { type: 'dir'; dir: Direction } | { type: 'phase' }): void {
    if (this.role === 'guest' && this.conn?.open) {
      this.conn.send(msg);
    }
  }

  disconnect(): void {
    this.conn?.close();
    this.peer?.destroy();
    this.conn = null;
    this.peer = null;
    this.role = 'none';
    this.roomId = '';
  }
}
