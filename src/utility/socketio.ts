import { io, Socket } from "socket.io-client";
 
let socket: Socket | null = null;
 
export const getSocket = (url: string): Socket => {
  if (!socket) {
    socket = io(url, {
      transports: ["websocket"],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
  }
  return socket;
};