// WebSocketConnection.tsx
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  ReactNode,
} from 'react';
import {Client, IMessage, StompSubscription} from '@stomp/stompjs';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface WebSocketContextType {
  isConnected: boolean;
  placeBid: (userData: BidUserData) => Promise<any>;
  getTopThreeBids: (bidCarId: string) => void;
  topThreeBidsAmount: any[];
  topThreeBidsAmountArray: any[];
  getLiveCars: () => void;
  liveCars: any[];
  refreshTopThreeBids: (bidCarId: string) => Promise<any>;
  client: Client | null;
  subscriptions: React.MutableRefObject<Record<string, StompSubscription>>;
  connectWebSocket: (authToken?: string) => void;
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

const API_ENDPOINT_WS = 'ws://10.0.2.2:8086/Aucbidding';
const API_ENDPOINT_HTTP =
  'http://10.0.2.2:8086/biddingHTTP/liveCars';

export const WebSocketProvider: React.FC<WebSocketProviderProps> = ({
  children,
}) => {
  const [isConnected, setIsConnected] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<string>('disconnected');
  const [client, setClient] = useState<Client | null>(null);

  const [topThreeBidsAmount, setTopThreeBidsAmount] = useState<any[]>([]);
  const [topThreeBidsAmountArray, setTopThreeBidsAmountArray] = useState<any[]>(
    [],
  );
  const [liveCars, setLiveCars] = useState<any[]>([]);

  const subscriptions = useRef<Record<string, StompSubscription>>({});
  const reconnectAttempts = useRef(0);
  const maxReconnectAttempts = 3;
  const isConnecting = useRef(false);
  const authTokenRef = useRef<string | null>(null);
  const connectionTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const stompClientRef = useRef<Client | null>(null);

  const TOKEN_KEY = 'auth_token';

  // --- Load Stored Token ---
  useEffect(() => {
    loadStoredToken();
  }, []);

  const loadStoredToken = async () => {
    try {
      const token = await AsyncStorage.getItem(TOKEN_KEY);
      if (token) {
        authTokenRef.current = token;
        console.log('✅ Loaded stored token');
      }
    } catch (error) {
      console.error('❌ Error loading stored token:', error);
    }
  };

  const clearConnectionTimeout = () => {
    if (connectionTimeoutRef.current) {
      clearTimeout(connectionTimeoutRef.current);
      connectionTimeoutRef.current = null;
    }
  };

  // --- Fetch Live Cars via HTTP API ---
  const fetchLiveCarsViaHTTP = async () => {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (authTokenRef.current)
        headers['Authorization'] = `Bearer ${authTokenRef.current}`;

      const response = await fetch(API_ENDPOINT_HTTP, {method: 'GET', headers});
      console.log(`📡 HTTP Response Status: ${response.status}`);

      if (!response.ok) {
        throw new Error(`HTTP Error: ${response.status}`);
      }

      const carsData = await response.json();
      if (Array.isArray(carsData)) {
        const transformedData = carsData.map((car: any) => ({
          id: car.id || car.carId || car.bidCarId || String(Math.random()),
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
        }));
        setLiveCars(transformedData);
        console.log('\n' + '🔥'.repeat(35));
        console.log('✅ INITIAL CARS FETCHED FROM HTTP!');
        console.log(`🚗 Total Cars: ${transformedData.length}`);
        console.log(`📦 Cars: ${transformedData.map(c => `${c.make} ${c.model}`).join(', ')}`);
        console.log('🔥'.repeat(35) + '\n');
      } else {
        console.warn('⚠️ Unexpected data format from live cars API');
      }

      return true;
    } catch (error) {
      console.error('❌ Failed to fetch live cars from HTTP:', error);
      return false;
    }
  };

  // --- Connect WebSocket ---
  const connectWebSocket = async (authToken?: string) => {
    clearConnectionTimeout();
    if (authToken) {
      authTokenRef.current = authToken;
      await AsyncStorage.setItem(TOKEN_KEY, authToken);
      console.log('✅ Token stored for WebSocket connection');
    }
    if (isConnecting.current) {
      console.log('🔄 Connection already in progress...');
      return;
    }

    setConnectionStatus('connecting');
    setConnectionError(null);
    isConnecting.current = true;

    console.log('\n' + '═'.repeat(70));
    console.log('🚀 STARTING CONNECTION PROCESS');
    console.log('═'.repeat(70));

    // Step 1: Fetch initial cars via HTTP
    console.log('📡 Step 1: Fetching INITIAL live cars from HTTP...');
    console.log('🌐 HTTP URL: http://10.0.2.2:8086/biddingHTTP/liveCars');
    const success = await fetchLiveCarsViaHTTP();

    if (success) {
      // Step 2: Setup WebSocket for real-time updates
      console.log('📡 Step 2: Setting up WebSocket for LIVE UPDATES...');
      console.log('🌐 WebSocket URL: ws://10.0.2.2:8086/Aucbidding');
      setupWebSocketClient();
      setIsConnected(true);
      setIsAuthenticated(true);
      setConnectionStatus('connected');
      reconnectAttempts.current = 0;
      isConnecting.current = false;
      console.log('═'.repeat(70));
      console.log('✅ CONNECTION COMPLETE:');
      console.log('   ✅ Initial cars loaded from HTTP');
      console.log('   ✅ WebSocket connected for live updates');
      console.log('═'.repeat(70) + '\n');
    } else {
      console.log('❌ Failed to fetch initial cars from HTTP');
      setConnectionStatus('error');
      setConnectionError('Unable to fetch live cars');
      isConnecting.current = false;
      handleReconnect();
    }
  };

  const handleReconnect = () => {
    if (reconnectAttempts.current < maxReconnectAttempts) {
      reconnectAttempts.current += 1;
      console.log(
        `🔄 Reconnect attempt ${reconnectAttempts.current}/${maxReconnectAttempts}`,
      );
      setTimeout(() => {
        if (!isConnecting.current && authTokenRef.current) connectWebSocket();
      }, 3000);
    } else {
      console.error('🛑 Max reconnection attempts reached');
      setConnectionError(
        'Unable to connect to server. Please restart the app.',
      );
    }
  };

  // --- Setup WebSocket Client ---
  const setupWebSocketClient = () => {
    if (stompClientRef.current && stompClientRef.current.connected) return;

    const client = new Client({
      brokerURL: API_ENDPOINT_WS,
      connectHeaders: {Authorization: `Bearer ${authTokenRef.current}`},
      debug: msg => console.log('[STOMP DEBUG]', msg),
      reconnectDelay: 5000,
      heartbeatIncoming: 4000,
      heartbeatOutgoing: 4000,
    });

    client.onConnect = () => {
      console.log('✅ STOMP WebSocket Connected Successfully!');
      console.log('🔔 Subscribing to /topic/liveCars...');
      setIsConnected(true);

      const liveCarsSub = client.subscribe(
        '/topic/liveCars',
        (message: IMessage) => {
          try {
            console.log('\n' + '⚡'.repeat(35));
            console.log('⚡ LIVE UPDATE FROM WEBSOCKET!');
            console.log('📡 Source: ws://10.0.2.2:8086/Aucbidding');
            console.log('📢 Topic: /topic/liveCars');
            console.log('⏰ Time:', new Date().toLocaleTimeString());

            const carsData = JSON.parse(message.body);
            if (Array.isArray(carsData)) {
              const transformedData = carsData.map((car: any) => ({
                id:
                  car.id || car.carId || car.bidCarId || String(Math.random()),
                imageUrl: car.imageUrl || car.image || car.carImage,
                city: car.city || 'Unknown',
                make: car.make || 'Car',
                model: car.model || 'Model',
                currentBid: car.currentBid || 0,
                ...car,
              }));
              setLiveCars(transformedData);
              console.log(`✅ Updated ${transformedData.length} cars via WebSocket`);
              console.log(`🚗 Cars: ${transformedData.map(c => `${c.make} ${c.model}`).join(', ')}`);
              console.log('⚡'.repeat(35) + '\n');
            }
          } catch (err) {
            console.error('❌ Error parsing /topic/liveCars message:', err);
          }
        },
      );

      subscriptions.current['/topic/liveCars'] = liveCarsSub;
      console.log('✅ Successfully subscribed to /topic/liveCars');
      console.log('⏳ Listening for real-time updates...');
    };

    client.onWebSocketClose = () => {
      console.warn('⚠️ WebSocket closed');
      setConnectionStatus('disconnected');
      handleReconnect();
    };

    client.activate();
    stompClientRef.current = client;
    setClient(client);
  };

  const getLiveCars = () => {
    console.log('🔄 Manual refresh requested - fetching cars from HTTP...');
    fetchLiveCarsViaHTTP();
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
      if (stompClientRef.current?.connected) {
        try {
          stompClientRef.current.publish({
            destination: '/app/placeBid',
            body: JSON.stringify(bid),
          });
          resolve({status: 'success', message: 'Bid placed successfully'});
        } catch (error) {
          console.error('Error placing bid:', error);
          reject(error);
        }
      } else reject('STOMP client not connected.');
    });
  };

  const disconnectWebSocket = () => {
    setConnectionStatus('disconnected');
    isConnecting.current = false;
    clearConnectionTimeout();

    Object.values(subscriptions.current).forEach(sub => sub.unsubscribe());
    subscriptions.current = {};

    stompClientRef.current?.deactivate();
    stompClientRef.current = null;

    setIsConnected(false);
    setIsAuthenticated(false);
    setClient(null);
    setLiveCars([]);
    setTopThreeBidsAmount([]);
    setTopThreeBidsAmountArray([]);
  };

  const contextValue: WebSocketContextType = {
    isConnected,
    placeBid,
    getTopThreeBids: () => {},
    topThreeBidsAmount,
    topThreeBidsAmountArray,
    getLiveCars,
    liveCars,
    refreshTopThreeBids: async () => [],
    client,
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