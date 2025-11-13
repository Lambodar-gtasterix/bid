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

// Use raw WebSocket endpoint (backend supports both SockJS and raw WebSocket)
// Raw WebSocket: /Aucbidding/websocket
// SockJS: /Aucbidding (for browser-based clients)
const API_ENDPOINT_WS = 'ws://10.0.2.2:8086/Aucbidding/websocket';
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
      console.log('📦 HTTP Response data sample:', JSON.stringify(carsData).substring(0, 200) + '...');

      if (Array.isArray(carsData)) {
        // Transform BidCarsDTO to UI format (same as WebSocket)
        const transformedData = carsData.map((car: any) => ({
          id: car.bidCarId || car.id || String(Math.random()),
          bidCarId: car.bidCarId,
          beadingCarId: car.beadingCarId,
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
          currentBid: car.currentBid || car.basePrice || car.highestBid || car.startingBid || 0,
          createdAt: car.createdAt,
          closingTime: car.closingTime,
          auctionStartTime: car.createdAt || car.auctionStartTime,
          auctionEndTime: car.closingTime || car.auctionEndTime,
          ...car,
        }));
        setLiveCars(transformedData);
        console.log('\n' + '🔥'.repeat(35));
        console.log('✅ INITIAL CARS FETCHED FROM HTTP!');
        console.log(`🚗 Total Cars: ${transformedData.length}`);
        console.log(`📦 Sample: ${transformedData.slice(0, 2).map(c => `${c.make} ${c.model} (bidCarId:${c.bidCarId})`).join(', ')}`);
        console.log('🔥'.repeat(35) + '\n');
      } else {
        console.warn('⚠️ Unexpected data format from live cars API - expected array, got:', typeof carsData);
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
    console.log('🚀 STEP 1: Pre-populate via HTTP (as per backend recommendation)');
    console.log('📡 Fetching from:', API_ENDPOINT_HTTP);
    console.log('═'.repeat(70));

    // STEP 1: Pre-populate grid with HTTP data (backend recommendation)
    const httpSuccess = await fetchLiveCarsViaHTTP();
    if (httpSuccess) {
      console.log('✅ HTTP pre-population successful');
    } else {
      console.log('⚠️ HTTP pre-population failed, continuing with WebSocket...');
    }

    console.log('\n' + '═'.repeat(70));
    console.log('🚀 STEP 2: CONNECTING TO WEBSOCKET');
    console.log('🌐 WebSocket URL:', API_ENDPOINT_WS);
    console.log('📢 Will subscribe to: /topic/liveCars');
    console.log('📤 Will request from: /app/liveCars');
    console.log('═'.repeat(70));

    // STEP 2: Setup WebSocket for real-time updates
    setupWebSocketClient();

    // Connection status will be set in onConnect callback
    isConnecting.current = false;

    console.log('⏳ Waiting for WebSocket to connect...');
    console.log('═'.repeat(70) + '\n');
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

    console.log('🔧 Creating WebSocket client...');
    console.log('   URL:', API_ENDPOINT_WS);
    console.log('   Auth Token:', authTokenRef.current ? 'Present ✅' : 'Missing ❌');

    const client = new Client({
      brokerURL: API_ENDPOINT_WS,
      connectHeaders: {
        Authorization: `Bearer ${authTokenRef.current}`,
      },
      debug: (msg) => {
        console.log('[STOMP DEBUG]', msg);
      },
      reconnectDelay: 5000,
      heartbeatIncoming: 4000,
      heartbeatOutgoing: 4000,

      // Error handlers
      onStompError: (frame) => {
        console.error('\n' + '❌'.repeat(35));
        console.error('❌ STOMP ERROR OCCURRED!');
        console.error('Error:', frame.headers['message']);
        console.error('Details:', frame.body);
        console.error('❌'.repeat(35) + '\n');
        setConnectionStatus('error');
        setConnectionError('STOMP connection failed: ' + frame.headers['message']);
        setIsConnected(false);
      },

      onWebSocketError: (event) => {
        console.error('\n' + '❌'.repeat(35));
        console.error('❌ WEBSOCKET ERROR OCCURRED!');
        console.error('Event:', event);
        console.error('❌'.repeat(35) + '\n');
        setConnectionStatus('error');
        setConnectionError('WebSocket connection error');
        setIsConnected(false);
      },

      onWebSocketClose: (event) => {
        console.warn('\n' + '⚠️'.repeat(35));
        console.warn('⚠️ WebSocket CLOSED!');
        console.warn('Code:', event.code);
        console.warn('Reason:', event.reason);
        console.warn('Was Clean:', event.wasClean);
        console.warn('⚠️'.repeat(35) + '\n');
        setConnectionStatus('disconnected');
        setIsConnected(false);
        handleReconnect();
      },
    });

    client.onConnect = () => {
      console.log('\n' + '═'.repeat(70));
      console.log('✅ STOMP WebSocket Connected Successfully!');
      console.log('🌐 Connected to:', API_ENDPOINT_WS);
      console.log('═'.repeat(70));

      // Clear connection timeout since we're connected
      clearConnectionTimeout();

      // Set connection status
      setIsConnected(true);
      setIsAuthenticated(true);
      setConnectionStatus('connected');
      setConnectionError(null);
      reconnectAttempts.current = 0;

      console.log('🔔 Subscribing to /topic/liveCars...');

      const liveCarsSub = client.subscribe(
        '/topic/liveCars',
        (message: IMessage) => {
          try {
            console.log('\n' + '⚡'.repeat(35));
            console.log('⚡ LIVE UPDATE FROM WEBSOCKET!');
            console.log('📡 Source:', API_ENDPOINT_WS);
            console.log('📢 Topic: /topic/liveCars');
            console.log('⏰ Time:', new Date().toLocaleTimeString());

            const carsData = JSON.parse(message.body);
            console.log('📦 Raw data received:', JSON.stringify(carsData).substring(0, 200) + '...');

            if (Array.isArray(carsData)) {
              // Transform BidCarsDTO to UI format
              // BidCarsDTO fields: bidCarId, beadingCarId, createdAt, closingTime, basePrice, userId
              const transformedData = carsData.map((car: any) => {
                console.log('🔍 Processing car from WebSocket:', {
                  bidCarId: car.bidCarId,
                  beadingCarId: car.beadingCarId,
                  basePrice: car.basePrice,
                  closingTime: car.closingTime,
                });
                return {
                  id: car.bidCarId || car.id || String(Math.random()),
                  bidCarId: car.bidCarId,
                  beadingCarId: car.beadingCarId,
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
                  currentBid: car.currentBid || car.basePrice || car.highestBid || car.startingBid || 0,
                  createdAt: car.createdAt,
                  closingTime: car.closingTime,
                  auctionStartTime: car.createdAt || car.auctionStartTime,
                  auctionEndTime: car.closingTime || car.auctionEndTime,
                  ...car,
                };
              });
              setLiveCars(transformedData);
              console.log(`✅ LIVE CARS RECEIVED FROM WEBSOCKET!`);
              console.log(`🚗 Total Cars: ${transformedData.length}`);
              console.log(`📦 Sample car IDs: ${transformedData.slice(0, 3).map(c => `bidCarId:${c.bidCarId}, beadingCarId:${c.beadingCarId}`).join(' | ')}`);
              console.log('⚡'.repeat(35) + '\n');
            } else {
              console.warn('⚠️ Received non-array data from /topic/liveCars:', typeof carsData);
            }
          } catch (err) {
            console.error('❌ Error parsing /topic/liveCars message:', err);
            console.error('❌ Message body:', message.body.substring(0, 500));
          }
        },
      );

      subscriptions.current['/topic/liveCars'] = liveCarsSub;
      console.log('✅ Successfully subscribed to /topic/liveCars');
      console.log('📋 Subscription ID:', liveCarsSub.id);

      // Request initial live cars from backend
      console.log('═'.repeat(70));
      console.log('📤 Requesting live cars from backend...');
      console.log('🎯 Sending message to: /app/liveCars');

      try {
        client.publish({
          destination: '/app/liveCars',
          body: JSON.stringify({}),
        });
        console.log('✅ Request sent successfully!');
        console.log('⏳ Waiting for backend to respond with live cars...');
        console.log('═'.repeat(70) + '\n');
      } catch (err) {
        console.error('❌ Failed to request live cars:', err);
        console.log('═'.repeat(70) + '\n');
      }
    };

    console.log('🚀 Activating WebSocket client...');

    // Add connection timeout
    connectionTimeoutRef.current = setTimeout(() => {
      if (!client.connected) {
        console.error('\n' + '❌'.repeat(35));
        console.error('❌ CONNECTION TIMEOUT!');
        console.error('WebSocket failed to connect within 10 seconds');
        console.error('Possible issues:');
        console.error('  1. Backend WebSocket endpoint not running');
        console.error('  2. Wrong URL - should be: ws://IP:PORT/Aucbidding/websocket');
        console.error('  3. Firewall/network blocking connection');
        console.error('  4. Backend requires different authentication');
        console.error('❌'.repeat(35) + '\n');
        setConnectionStatus('error');
        setConnectionError('Connection timeout - WebSocket failed to connect');
        setIsConnected(false);
      }
    }, 10000);

    client.activate();
    stompClientRef.current = client;
    setClient(client);
  };

  const getLiveCars = () => {
    console.log('🔄 Manual refresh requested');

    if (stompClientRef.current?.connected) {
      try {
        console.log('📤 Sending request to /app/liveCars...');
        stompClientRef.current.publish({
          destination: '/app/liveCars',
          body: JSON.stringify({}),
        });
        console.log('✅ Request sent - waiting for backend response on /topic/liveCars');
      } catch (err) {
        console.error('❌ Failed to send request:', err);
      }
    } else {
      console.log('⚠️  WebSocket not connected');
    }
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