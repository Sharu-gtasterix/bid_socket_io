// // WebSocketConnection.tsx
import React,
{
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
} from 'react';
import { Socket } from 'socket.io-client';
import { getSocket } from './socketio';
 
interface WebSocketContextType {
  isConnected: boolean;
  placeBid: (userData: BidUserData) => Promise<any>;
  getTopThreeBids: (bidCarId: string) => void;
  topThreeBidsAmount: any[];
  topThreeBidsAmountArray: any[];
  getLiveCars: () => void;
  liveCars: any[];
  refreshTopThreeBids: (bidCarId: string) => Promise<any>;
  client: Socket | null;
  subscriptions: React.MutableRefObject<Record<string, any>>;
  connectWebSocket: () => void;
  disconnectWebSocket: () => void;
  isAuthenticated: boolean;
  connectionError: string | null;
  connectionStatus: string;
}
 
interface WebSocketProviderProps {
  children: ReactNode;
}
 
interface BidUserData {
  userId: string;
  bidCarId: string;
  amount: number;
}
 
const WebSocketContext = createContext<WebSocketContextType | null>(null);
 
// WebSocket endpoint configuration - connect to root namespace used by backend SocketIOServer
const SOCKET_IO_URL = 'http://10.242.78.143:3000';
 
// Optional: enable client-side polling of getLiveCars (disabled; we rely on server push instead)
const ENABLE_PERIODIC_LIVE_CARS_POLLING = false;
 
// Toggle for client-side Socket.IO debug logging
const ENABLE_SOCKET_DEBUG_LOGS = false;
 
const debugLog = (...args: any[]) => {
  if (ENABLE_SOCKET_DEBUG_LOGS) {
    // eslint-disable-next-line no-console
    console.log(...args);
  }
};
 
const debugError = (...args: any[]) => {
  if (ENABLE_SOCKET_DEBUG_LOGS) {
    // eslint-disable-next-line no-console
    console.error(...args);
  }
};
 
export const WebSocketProvider: React.FC<WebSocketProviderProps> = ({
  children,
}) => {
  const [isConnected, setIsConnected] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<string>('disconnected');
  const [socket, setSocket] = useState<Socket | null>(null);
 
  const [topThreeBidsAmount, setTopThreeBidsAmount] = useState<any[]>([]);
  const [topThreeBidsAmountArray, setTopThreeBidsAmountArray] = useState<any[]>(
    [],
  );
  const [liveCars, setLiveCars] = useState<any[]>([]);
 
  const reconnectAttempts = useRef(0);
  const maxReconnectAttempts = 3;
  const isConnecting = useRef(false);
  const connectionTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const listenersAttachedRef = useRef(false);
  const lastLiveCarsCountRef = useRef<number | null>(null);
 
  const subscriptions = useRef<Record<string, any>>({});
 
  const clearConnectionTimeout = () => {
    if (connectionTimeoutRef.current) {
      clearTimeout(connectionTimeoutRef.current);
      connectionTimeoutRef.current = null;
    }
  };
 
  const transformCars = (carsData: any[]): any[] => {
    return carsData.map((car: any) => {
      // Prefer bidCarId/beadingCarId as stable identifiers so we can fetch details/images correctly
      const bidId = car.bidCarId ?? car.bidcarid ?? car.carId ?? car.id;
      const beadingId = car.beadingCarId ?? car.beadingcarid ?? bidId;
      const id = String(bidId ?? beadingId ?? car.id ?? car.carId ?? Math.random());
 
      return {
        id,
        // Also keep numeric IDs for backend HTTP detail/image APIs
        bidCarId: bidId,
        beadingCarId: beadingId,
        imageUrl: car.imageUrl || car.image || car.carImage,
        isScrap: car.isScrap || car.scrap || false,
        city: car.city || car.location || 'Unknown',
        rtoCode: car.rtoCode || car.rto || 'N/A',
        make: car.make || car.brand || car.manufacturer || 'Car',
        model: car.model || car.modelName || 'Model',
        variant: car.variant || car.variantName || 'Variant',
        engine: car.engine || car.engineCapacity || '1.0L',
        kmsDriven: car.kmsDriven || car.kilometers || car.mileage || 0,
        owner: car.owner || car.ownerType || '1st Owner',
        fuelType: car.fuelType || car.fuel || 'Petrol',
        remainingTime: car.remainingTime || car.timeLeft || '01:30:00',
        currentBid: car.currentBid || car.highestBid || car.startingBid || 0,
        ...car,
      };
    });
  };
 
  const attachSocketListeners = (s: Socket) => {
    if (listenersAttachedRef.current) return;
 
    s.on('connect', () => {
      debugLog('✅ Socket.IO connected', s.id);
      setIsConnected(true);
      setConnectionStatus('connected');
      setConnectionError(null);
      setIsAuthenticated(true);
      reconnectAttempts.current = 0;
     
      // Fetch live cars immediately after connection via Socket.IO
      debugLog('📤 Fetching live cars on connection...');
      s.emit('getLiveCars');
    });
 
    s.on('disconnect', () => {
      debugLog('⚠️ Socket.IO disconnected');
      setIsConnected(false);
      setConnectionStatus('disconnected');
    });
 
    // Listen for live cars data from server
    s.on('liveCars', (carsData: any[]) => {
      if (Array.isArray(carsData)) {
        const transformed = transformCars(carsData);
        setLiveCars(transformed);
 
        // Only log when the number of live cars actually changes to avoid spam
        const newCount = transformed.length;
        if (lastLiveCarsCountRef.current === null || lastLiveCarsCountRef.current !== newCount) {
          debugLog(`🚗 Live cars received via Socket.IO: ${newCount} cars`);
          lastLiveCarsCountRef.current = newCount;
        }
      }
    });
 
    // Listen for updated live cars (real-time updates)
    s.on('liveCarUpdate', (carData: any) => {
      debugLog('🚗 Live car update received:', carData);
      setLiveCars((prevCars) => {
        const updatedCars = prevCars.map((car) =>
          car.id === carData.id ? { ...car, ...carData } : car
        );
        return updatedCars;
      });
    });
 
    // Listen for new live cars added
    s.on('newLiveCar', (carData: any) => {
      debugLog('🚗 New live car added:', carData);
      const transformed = transformCars([carData]);
      setLiveCars((prevCars) => [...prevCars, ...transformed]);
    });
 
    s.on('topThreeBids', (bidsData: any[]) => {
      if (Array.isArray(bidsData)) {
        setTopThreeBidsAmount(bidsData);
        setTopThreeBidsAmountArray(bidsData);
        debugLog(`💰 Top three bids received: ${bidsData.length}`);
      }
    });
 
    s.on('error', (err: any) => {
      debugError('❌ Socket.IO error:', err);
      setConnectionError(typeof err === 'string' ? err : (err?.message || 'Socket error'));
      setConnectionStatus('error');
      // Stop marking as connected so polling interval stops
      setIsConnected(false);
    });
 
    listenersAttachedRef.current = true;
  };
 
  const connectLiveCarsSocket = () => {
    debugLog(`📡 Connecting to Socket.IO: ${SOCKET_IO_URL}`);
 
    if (socket && socket.connected) {
      attachSocketListeners(socket);
      return true;
    }
 
    try {
      const s = getSocket(SOCKET_IO_URL);
      attachSocketListeners(s);
      setSocket(s);
      return true;
    } catch (e) {
      debugError('❌ Failed to init Socket.IO:', e);
      return false;
    }
  };
 
  const connectWebSocket = async () => {
    clearConnectionTimeout();
 
    if (isConnecting.current) {
      debugLog('🔄 Connection already in progress...');
      return;
    }
 
    setConnectionStatus('connecting');
    setConnectionError(null);
    isConnecting.current = true;
 
    const success = connectLiveCarsSocket();
 
    if (success) {
      isConnecting.current = false;
      debugLog('✅ Connected via Socket.IO');
    } else {
      setConnectionStatus('error');
      setConnectionError('Unable to connect to Socket.IO gateway');
      isConnecting.current = false;
      handleReconnect();
    }
  };
 
  const handleReconnect = () => {
    if (reconnectAttempts.current < maxReconnectAttempts) {
      reconnectAttempts.current += 1;
      debugLog(
        `🔄 Reconnect attempt ${reconnectAttempts.current}/${maxReconnectAttempts}`,
      );
      setTimeout(() => {
        if (!isConnecting.current) connectWebSocket();
      }, 3000);
    } else {
      debugError('🛑 Max reconnection attempts reached');
      setConnectionError(
        'Unable to connect to server. Please restart the app.',
      );
    }
  };
 
  // Auto-connect on mount and fetch live cars periodically
  useEffect(() => {
    connectWebSocket();
 
    return () => {
      disconnectWebSocket();
    };
  }, []);
 
  // NOTE: We intentionally do NOT poll getLiveCars in a loop anymore to avoid
  // repeated backend errors and console spam. Live cars are fetched:
  // 1. Once on socket connect (see connect handler)
  // 2. On-demand via getLiveCars()
 
  const getLiveCars = () => {
    if (socket && socket.connected) {
      socket.emit('getLiveCars');
      debugLog('📤 Emitted getLiveCars over Socket.IO');
    } else {
      debugLog('⚠️ Socket.IO not connected yet');
    }
  };
 
  const getTopThreeBids = (bidCarId: string) => {
    if (socket && socket.connected) {
      socket.emit('getTopThreeBids', { bidCarId });
      debugLog(`📤 Emitted getTopThreeBids for car: ${bidCarId}`);
    } else {
      debugLog('⚠️ Socket.IO not connected yet');
    }
  };
 
  const refreshTopThreeBids = (bidCarId: string): Promise<any> => {
    return new Promise((resolve, reject) => {
      if (!socket || !socket.connected) {
        reject('Socket.IO not connected');
        return;
      }
 
      const handler = (response: any) => {
        socket.off('topThreeBidsResponse', handler);
        resolve(response);
      };
 
      socket.on('topThreeBidsResponse', handler);
      socket.emit('refreshTopThreeBids', { bidCarId });
      debugLog(`📤 Emitted refreshTopThreeBids for car: ${bidCarId}`);
    });
  };
 
  const placeBid = (userData: BidUserData): Promise<any> => {
    const bid = {
      placedBidId: null,
      userId: userData.userId,
      bidCarId: userData.bidCarId,
      amount: userData.amount,
      dateTime: new Date().toISOString(),
    };
 
    return new Promise((resolve, reject) => {
      if (!socket || !socket.connected) {
        reject('Socket.IO not connected');
        return;
      }
 
      const handler = (response: any) => {
        socket.off('placeBidResult', handler);
        resolve(response);
      };
 
      socket.on('placeBidResult', handler);
      socket.emit('placeBid', bid);
      debugLog('📤 Emitted placeBid over Socket.IO');
    });
  };
 
  const disconnectWebSocket = () => {
    setConnectionStatus('disconnected');
    isConnecting.current = false;
    clearConnectionTimeout();
 
    if (socket) {
      socket.disconnect();
    }
 
    setIsConnected(false);
    setIsAuthenticated(false);
    setSocket(null);
    setLiveCars([]);
    setTopThreeBidsAmount([]);
    setTopThreeBidsAmountArray([]);
    listenersAttachedRef.current = false;
  };
 
  // Optionally poll getLiveCars on an interval (disabled by default to avoid backend loops)
  useEffect(() => {
    if (!ENABLE_PERIODIC_LIVE_CARS_POLLING) return;
 
    let interval: NodeJS.Timeout | undefined;
 
    if (isConnected && socket) {
      interval = setInterval(() => {
        socket.emit('getLiveCars');
      }, 5000);
    }
 
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isConnected, socket]);
 
  const contextValue: WebSocketContextType = {
    isConnected,
    placeBid,
    getTopThreeBids,
    topThreeBidsAmount,
    topThreeBidsAmountArray,
    getLiveCars,
    liveCars,
    refreshTopThreeBids,
    client: socket,
    subscriptions,
    connectWebSocket,
    disconnectWebSocket,
    isAuthenticated,
    connectionError,
    connectionStatus,
  };
 
  return (
    <WebSocketContext.Provider value={contextValue}>
      {children}
    </WebSocketContext.Provider>
  );
};
 
export const useWebSocket = (): WebSocketContextType => {
  const context = useContext(WebSocketContext);
  if (!context)
    throw new Error('useWebSocket must be used within a WebSocketProvider');
  return context;
};
 
 
 