import { useEffect, useState } from "react";
import { fetchOrderStreamTicket, ROOT_BASE } from "../api";
import { apiConfiguration, orderStreamUrl } from "../api/config";

export function useOrderWebSocket(identity: string | undefined, reconcile: () => void) {
  const [isConnected, setIsConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    if (!identity || apiConfiguration.problem) return;
    let stopped = false;
    let socket: WebSocket | undefined;
    let retry: number | undefined;
    let idle: number | undefined;
    let delay = 1000;

    function scheduleReconnect() {
      window.clearTimeout(idle);
      if (stopped) return;
      setIsConnected(false);
      setReconnecting(true);
      retry = window.setTimeout(open, delay + Math.random() * 500);
      delay = Math.min(delay * 2, 30_000);
    }

    async function open() {
      try {
        const ticket = await fetchOrderStreamTicket();
        if (stopped) return;
        const stream = new WebSocket(orderStreamUrl(ROOT_BASE, window.location.origin), ["orderflow.v1", ticket]);
        socket = stream;
        idle = window.setTimeout(() => stream.close(), 30_000);
        stream.onmessage = ({ data }) => {
          if (stopped) return;
          window.clearTimeout(idle);
          idle = window.setTimeout(() => stream.close(), 30_000);
          try {
            const { type } = JSON.parse(data);
            if (type === "RESYNC") {
              delay = 1000;
              setIsConnected(true);
              setReconnecting(false);
            }
            if (type === "RESYNC" || type === "ORDERS_CHANGED") reconcile();
          } catch {
            stream.close();
          }
        };
        stream.onclose = scheduleReconnect;
        stream.onerror = () => stream.close();
      } catch {
        scheduleReconnect();
      }
    }

    void open();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.clearTimeout(idle);
      socket?.close();
      setIsConnected(false);
      setReconnecting(false);
    };
  }, [identity, reconcile]);

  return { isConnected, reconnecting };
}
