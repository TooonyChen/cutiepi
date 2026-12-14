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
  return (handlers) => {
    let closedByUs = false;
    let live: Awaited<ReturnType<typeof connectSocket>> | null = null;
    const queue: string[] = [];
    void (async () => {
      try {
        live = await connectSocket(socketUrl(connection, false), { headers: { authorization: `Bearer ${connection.token}` } });
        for (const text of queue.splice(0)) await live.write(text);
        for (;;) {
          const data = await live.read();
          if (data === null) break;
          if (typeof data === "string") handlers.onMessage(data);
        }
      } catch {
        // Closed or refused: reported below.
      }
      if (!closedByUs) handlers.onClose();
    })();
    return {
      send: (text) => {
        if (live) void live.write(text);
        else queue.push(text);
      },
      close: () => {
        closedByUs = true;
        void live?.close();
      },
    };
  };
}
