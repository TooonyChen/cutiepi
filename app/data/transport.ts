// The real network: fetch for the HTTP API and a WebSocket for the channel.
// On the web the token rides in the socket's address (a browser cannot set
// socket headers); elsewhere it goes in an Authorization header.

import { platform } from "nsh";
import { connect as connectSocket } from "websocket";
import { type Connection, type HttpFetch, socketUrl } from "./api";
import type { OpenSocket } from "./store";

export const httpFetch: HttpFetch = async (url, request) => {
  const response = await fetch(url, {
    method: request.method,
    headers: request.headers,
    ...(request.body !== undefined ? { body: request.body } : {}),
  });
  return { status: response.status, text: () => response.text(), blob: () => response.blob() };
};

export function socketOpener(connection: Connection): OpenSocket {
  if (platform.os === "web") {
    return (handlers) => {
      const ws = new WebSocket(socketUrl(connection, true));
      let closed = false;
      const done = () => {
        if (closed) return;
        closed = true;
        handlers.onClose();
      };
      ws.onmessage = (event) => {
        if (typeof event.data === "string") handlers.onMessage(event.data);
      };
      ws.onclose = done;
      ws.onerror = done;
      return {
        send: (text) => ws.send(text),
        close: () => {
          closed = true;
          ws.close();
        },
      };
    };
  }
  return nativeSocketOpener(connection);
}

type NativeSocket = Pick<Awaited<ReturnType<typeof connectSocket>>, "read" | "write" | "close">;

export function nativeSocketOpener(
  connection: Connection,
  dial: (url: string, options: { headers: Record<string, string> }) => Promise<NativeSocket> = connectSocket,
): OpenSocket {
  return (handlers) => {
    let closedByUs = false;
    let live: NativeSocket | null = null;
    const queue: string[] = [];
    void (async () => {
      try {
        const opened = await dial(socketUrl(connection, false), { headers: { authorization: `Bearer ${connection.token}` } });
        // Closing cannot abort the native handshake. Close its result without ever forwarding data.
        if (closedByUs) {
          await opened.close();
          return;
        }
        live = opened;
        for (const text of queue.splice(0)) {
          if (closedByUs) return;
          await opened.write(text);
        }
        while (!closedByUs) {
          const data = await opened.read();
          if (closedByUs || data === null) break;
          if (typeof data === "string") handlers.onMessage(data);
        }
      } catch {
        // Closed or refused: reported below.
      }
      if (!closedByUs) handlers.onClose();
    })();
    return {
      send: (text) => {
        if (closedByUs) throw new Error("socket is closed");
        if (live) void live.write(text);
        else queue.push(text);
      },
      close: () => {
        if (closedByUs) return;
        closedByUs = true;
        queue.length = 0;
        // A local close never reports another disconnect, even if the native close rejects.
        void live?.close().catch(() => {});
      },
    };
  };
}
