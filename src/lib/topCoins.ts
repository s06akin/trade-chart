// Топ-100 монет по капитализации (CoinGecko) + доступность USDT-пар на Binance.
//
// Данные: один запрос при открытии модалки, кэш в памяти + localStorage
// (ключ tradechart.topcoins.v2, TTL 10 минут). Если сеть недоступна или CoinGecko
// отвечает 429 — отдаём stale-кэш (с пометкой stale), иначе статический офлайн-список.
//
// Доступность рынков: лениво при первом открытии тянем exchangeInfo спота и
// фьючерсов через fetchExchangeInfo и кэшируем результат в module-level Promise,
// чтобы не качать ≈1–2 МБ повторно. Строим Map<baseAsset, Set<symbol>> для USDT-пар.

import { fetchExchangeInfo } from './binance';
import type { SymbolInfo } from './types';

/** Монета из топ-100 CoinGecko. Числа могут отсутствовать (null). */
export interface TopCoin {
  rank: number;
  id: string;
  /** Верхний регистр, например 'BTC'. */
  symbol: string;
  name: string;
  image: string;
  price: number | null;
  change24h: number | null;
  marketCap: number | null;
}

export type TopCoinsSource = 'network' | 'cache' | 'fallback';

export interface TopCoinsResult {
  coins: TopCoin[];
  source: TopCoinsSource;
  /** Момент сохранения данных (ms). 0 для офлайн-списка. */
  savedAt: number;
  /** true — данные не свежие: просроченный кэш или офлайн-список из-за ошибки сети. */
  stale: boolean;
}

const COINGECKO_URL =
  'https://api.coingecko.com/api/v3/coins/markets' +
  '?vs_currency=usd&order=market_cap_desc&per_page=100&page=1' +
  '&sparkline=false&price_change_percentage=24h';

export const TOP_COINS_TTL_MS = 10 * 60 * 1000;
const TOP_COINS_CACHE_KEY = 'tradechart.topcoins.v2';

// ------------------------------------------------------------------ парсинг

function toFiniteOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** Валидация одной записи CoinGecko: строки/числа, symbol+name обязательны. */
function toCoin(raw: unknown, index: number): TopCoin | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const symbol = typeof r.symbol === 'string' ? r.symbol.trim().toUpperCase() : '';
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!symbol || !name) return null;
  const rank = toFiniteOrNull(r.market_cap_rank);
  return {
    rank: rank !== null && rank > 0 ? Math.round(rank) : index + 1,
    id: typeof r.id === 'string' && r.id !== '' ? r.id : symbol.toLowerCase(),
    symbol,
    name,
    image: typeof r.image === 'string' ? r.image : '',
    price: toFiniteOrNull(r.current_price),
    change24h: toFiniteOrNull(r.price_change_percentage_24h),
    marketCap: toFiniteOrNull(r.market_cap),
  };
}

// ------------------------------------------------------------------- кэш

interface TopCoinsCacheEntry {
  savedAt: number;
  coins: TopCoin[];
}

/** Кэш в памяти: переживёт повторное открытие модалки без чтения localStorage. */
let memoryCache: TopCoinsCacheEntry | null = null;

/** Безопасное чтение кэша (память → localStorage). Возвращает null, если нет/битый. */
export function loadCachedTopCoins(): TopCoinsCacheEntry | null {
  if (memoryCache) return memoryCache;
  try {
    const raw = window.localStorage.getItem(TOP_COINS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TopCoinsCacheEntry> | null;
    if (!parsed || typeof parsed.savedAt !== 'number' || !Array.isArray(parsed.coins)) return null;
    const coins = parsed.coins.filter(
      (c): c is TopCoin =>
        !!c && typeof c.symbol === 'string' && typeof c.name === 'string' && typeof c.rank === 'number',
    );
    if (coins.length === 0) return null;
    memoryCache = { savedAt: parsed.savedAt, coins };
    return memoryCache;
  } catch {
    return null;
  }
}

/** Безопасная запись кэша: память всегда, localStorage — как получится. */
export function saveCachedTopCoins(coins: TopCoin[]): void {
  memoryCache = { savedAt: Date.now(), coins };
  try {
    window.localStorage.setItem(TOP_COINS_CACHE_KEY, JSON.stringify(memoryCache));
  } catch {
    // приватный режим / переполнение квоты — остаётся кэш в памяти
  }
}

// ------------------------------------------------------------- офлайн-список

interface FallbackCoin {
  rank: number;
  id: string;
  symbol: string;
  name: string;
}

/**
 * Статический запасной топ-100 по капитализации (rank/symbol/name — CoinGecko,
 * срез на момент релиза). Используется только если недоступны и сеть, и кэш.
 */
const FALLBACK_TOP_COINS: FallbackCoin[] = [
  { rank: 1, id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
  { rank: 2, id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
  { rank: 3, id: 'tether', symbol: 'USDT', name: 'Tether' },
  { rank: 4, id: 'usd-coin', symbol: 'USDC', name: 'USDC' },
  { rank: 5, id: 'binancecoin', symbol: 'BNB', name: 'BNB' },
  { rank: 6, id: 'ripple', symbol: 'XRP', name: 'XRP' },
  { rank: 7, id: 'solana', symbol: 'SOL', name: 'Solana' },
  { rank: 8, id: 'figure-heloc', symbol: 'FIGR_HELOC', name: 'Figure Heloc' },
  { rank: 9, id: 'tron', symbol: 'TRX', name: 'TRON' },
  { rank: 10, id: 'hyperliquid', symbol: 'HYPE', name: 'Hyperliquid' },
  { rank: 11, id: 'zcash', symbol: 'ZEC', name: 'Zcash' },
  { rank: 12, id: 'leo-token', symbol: 'LEO', name: 'LEO Token' },
  { rank: 13, id: 'dogecoin', symbol: 'DOGE', name: 'Dogecoin' },
  { rank: 14, id: 'usds', symbol: 'USDS', name: 'USDS' },
  { rank: 15, id: 'monero', symbol: 'XMR', name: 'Monero' },
  { rank: 16, id: 'whitebit', symbol: 'WBT', name: 'WhiteBIT Coin' },
  { rank: 17, id: 'chainlink', symbol: 'LINK', name: 'Chainlink' },
  { rank: 18, id: 'ethena-usde', symbol: 'USDE', name: 'Ethena USDe' },
  { rank: 19, id: 'cardano', symbol: 'ADA', name: 'Cardano' },
  { rank: 20, id: 'stellar', symbol: 'XLM', name: 'Stellar' },
  { rank: 21, id: 'dai', symbol: 'DAI', name: 'Dai' },
  { rank: 22, id: 'bitcoin-cash', symbol: 'BCH', name: 'Bitcoin Cash' },
  { rank: 23, id: 'near', symbol: 'NEAR', name: 'NEAR Protocol' },
  { rank: 24, id: 'litecoin', symbol: 'LTC', name: 'Litecoin' },
  { rank: 25, id: 'tether-gold', symbol: 'XAUT', name: 'Tether Gold' },
  { rank: 26, id: 'ripple-usd', symbol: 'RLUSD', name: 'Ripple USD' },
  { rank: 27, id: 'bitway', symbol: 'BTW', name: 'Bitway' },
  { rank: 28, id: 'canton-network', symbol: 'CC', name: 'Canton' },
  { rank: 29, id: 'avalanche-2', symbol: 'AVAX', name: 'Avalanche' },
  { rank: 30, id: 'global-dollar', symbol: 'USDG', name: 'Global Dollar' },
  { rank: 31, id: 'hashnote-usyc', symbol: 'USYC', name: 'Circle USYC' },
  { rank: 32, id: 'paypal-usd', symbol: 'PYUSD', name: 'PayPal USD' },
  { rank: 33, id: 'uniswap', symbol: 'UNI', name: 'Uniswap' },
  { rank: 34, id: 'sui', symbol: 'SUI', name: 'Sui' },
  { rank: 35, id: 'ondo-us-dollar-yield', symbol: 'USDY', name: 'Ondo US Dollar Yield' },
  { rank: 36, id: 'the-open-network', symbol: 'GRAM', name: 'Gram (prev. Toncoin)' },
  { rank: 37, id: 'spiko-amundi-overnight-swap-fund-eur', symbol: 'EURSAFO', name: 'Spiko Amundi Overnight Swap Fund (EUR)' },
  { rank: 38, id: 'hedera-hashgraph', symbol: 'HBAR', name: 'Hedera' },
  { rank: 39, id: 'blackrock-usd-institutional-digital-liquidity-fund', symbol: 'BUIDL', name: 'BlackRock USD Institutional Digital Liquidity Fund' },
  { rank: 40, id: 'usd1-wlfi', symbol: 'USD1', name: 'USD1' },
  { rank: 41, id: 'shiba-inu', symbol: 'SHIB', name: 'Shiba Inu' },
  { rank: 42, id: 'crypto-com-chain', symbol: 'CRO', name: 'Cronos' },
  { rank: 43, id: 'okb', symbol: 'OKB', name: 'OKB' },
  { rank: 44, id: 'bittensor', symbol: 'TAO', name: 'Bittensor' },
  { rank: 45, id: 'united-stables', symbol: 'U', name: 'United Stables' },
  { rank: 46, id: 'quant-network', symbol: 'QNT', name: 'Quant' },
  { rank: 47, id: 'pax-gold', symbol: 'PAXG', name: 'PAX Gold' },
  { rank: 48, id: 'falcon-finance', symbol: 'USDF', name: 'Falcon USD' },
  { rank: 49, id: 'pepe', symbol: 'PEPE', name: 'Pepe' },
  { rank: 50, id: 'open-usd', symbol: 'OUSD', name: 'Open USD' },
  { rank: 51, id: 'usdd', symbol: 'USDD', name: 'USDD' },
  { rank: 52, id: 'ethena', symbol: 'ENA', name: 'Ethena' },
  { rank: 53, id: 'aave', symbol: 'AAVE', name: 'Aave' },
  { rank: 54, id: 'pieverse', symbol: 'PIEVERSE', name: 'Pieverse' },
  { rank: 55, id: 'bfusd', symbol: 'BFUSD', name: 'BFUSD' },
  { rank: 56, id: 'memecore', symbol: 'M', name: 'MemeCore' },
  { rank: 57, id: 'just', symbol: 'JST', name: 'JUST' },
  { rank: 58, id: 'rain', symbol: 'RAIN', name: 'Rain' },
  { rank: 59, id: 'htx-dao', symbol: 'HTX', name: 'HTX DAO' },
  { rank: 60, id: 'venice-token', symbol: 'VVV', name: 'Venice Token' },
  { rank: 61, id: 'usdgo', symbol: 'USDGO', name: 'USDGO' },
  { rank: 62, id: 'ondo-finance', symbol: 'ONDO', name: 'Ondo' },
  { rank: 63, id: 'sky', symbol: 'SKY', name: 'Sky' },
  { rank: 64, id: 'aster-2', symbol: 'ASTER', name: 'Aster' },
  { rank: 65, id: 'polkadot', symbol: 'DOT', name: 'Polkadot' },
  { rank: 66, id: 'morpho', symbol: 'MORPHO', name: 'Morpho' },
  { rank: 67, id: 'pump-fun', symbol: 'PUMP', name: 'Pump.fun' },
  { rank: 68, id: 'algorand', symbol: 'ALGO', name: 'Algorand' },
  { rank: 69, id: 'bitget-token', symbol: 'BGB', name: 'Bitget Token' },
  { rank: 70, id: 'internet-computer', symbol: 'ICP', name: 'Internet Computer' },
  { rank: 71, id: 'worldcoin-wld', symbol: 'WLD', name: 'Worldcoin' },
  { rank: 72, id: 'ethereum-classic', symbol: 'ETC', name: 'Ethereum Classic' },
  { rank: 73, id: 'superstate-short-duration-us-government-securities-fund-ustb', symbol: 'USTB', name: 'Invesco Short Duration US Government Securities Fund' },
  { rank: 74, id: 'mantle', symbol: 'MNT', name: 'Mantle' },
  { rank: 75, id: 'gatechain-token', symbol: 'GT', name: 'Gate' },
  { rank: 76, id: 'arbitrum', symbol: 'ARB', name: 'Arbitrum' },
  { rank: 77, id: 'pi-network', symbol: 'PI', name: 'Pi Network' },
  { rank: 78, id: 'sofiusd', symbol: 'SOFID', name: 'SoFiUSD' },
  { rank: 79, id: 'gho', symbol: 'GHO', name: 'GHO' },
  { rank: 80, id: 'kaspa', symbol: 'KAS', name: 'Kaspa' },
  { rank: 81, id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter' },
  { rank: 82, id: 'polygon-ecosystem-token', symbol: 'POL', name: 'POL (ex-MATIC)' },
  { rank: 83, id: 'pearl-2', symbol: 'PEARL', name: 'Pearl' },
  { rank: 84, id: 'midnight-3', symbol: 'NIGHT', name: 'Midnight' },
  { rank: 85, id: 'janus-henderson-anemoy-aaa-clo-fund', symbol: 'JAAA', name: 'Janus Henderson Anemoy AAA CLO Fund' },
  { rank: 86, id: 'render-token', symbol: 'RENDER', name: 'Render' },
  { rank: 87, id: 'kucoin-shares', symbol: 'KCS', name: 'KuCoin' },
  { rank: 88, id: 'beldex', symbol: 'BDX', name: 'Beldex' },
  { rank: 89, id: 'cosmos', symbol: 'ATOM', name: 'Cosmos Hub' },
  { rank: 90, id: 'usual-usd', symbol: 'USD0', name: 'Usual USD' },
  { rank: 91, id: 'pancakeswap-token', symbol: 'CAKE', name: 'PancakeSwap' },
  { rank: 92, id: 'lighter', symbol: 'LIT', name: 'Lighter' },
  { rank: 93, id: 'nexo', symbol: 'NEXO', name: 'NEXO' },
  { rank: 94, id: 'euro-coin', symbol: 'EURC', name: 'EURC' },
  { rank: 95, id: 'xdce-crowd-sale', symbol: 'XDC', name: 'XDC Network' },
  { rank: 96, id: 'true-usd', symbol: 'TUSD', name: 'TrueUSD' },
  { rank: 97, id: 'eutbl', symbol: 'EUTBL', name: 'Spiko EU T-Bills Money Market Fund' },
  { rank: 98, id: 'injective-protocol', symbol: 'INJ', name: 'Injective' },
  { rank: 99, id: 'bianrensheng', symbol: '币安人生', name: '币安人生 (BinanceLife)' },
  { rank: 100, id: 'layerzero', symbol: 'ZRO', name: 'LayerZero' },
];

function buildFallbackCoins(): TopCoin[] {
  return FALLBACK_TOP_COINS.map((c) => ({
    rank: c.rank,
    id: c.id,
    symbol: c.symbol,
    name: c.name,
    image: '',
    price: null,
    change24h: null,
    marketCap: null,
  }));
}

// -------------------------------------------------------------- сеть/кэш

/**
 * Один общий сетевой запрос: StrictMode/двойной монтаж и несколько
 * одновременных вызовов присоединяются к нему, а не спамят CoinGecko.
 */
let inFlightNetwork: Promise<TopCoinsResult> | null = null;

async function requestNetwork(): Promise<TopCoinsResult> {
  const res = await fetch(COINGECKO_URL);
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const raw: unknown = await res.json();
  if (!Array.isArray(raw)) throw new Error('CoinGecko: неожиданный формат ответа');
  const coins = raw
    .map(toCoin)
    .filter((c): c is TopCoin => c !== null)
    .slice(0, 100);
  if (coins.length < 10) throw new Error('CoinGecko: ответ почти пуст');
  coins.sort((a, b) => a.rank - b.rank);
  saveCachedTopCoins(coins);
  return { coins, source: 'network', savedAt: Date.now(), stale: false };
}

/**
 * Топ-100 монет. Без force — свежий кэш (TTL 10 минут) без сетевого запроса;
 * с force — запрос к сети с обновлением кэша. При ошибке сети — stale-кэш,
 * иначе статический офлайн-список. Бросает только при прерванном signal.
 */
export async function fetchTopCoins(
  signal?: AbortSignal,
  opts: { force?: boolean } = {},
): Promise<TopCoinsResult> {
  const force = opts.force === true;
  if (!force) {
    const cached = loadCachedTopCoins();
    if (cached && Date.now() - cached.savedAt < TOP_COINS_TTL_MS) {
      return { coins: cached.coins, source: 'cache', savedAt: cached.savedAt, stale: false };
    }
  }
  if (!inFlightNetwork) {
    inFlightNetwork = requestNetwork().finally(() => {
      inFlightNetwork = null;
    });
  }
  try {
    return await inFlightNetwork;
  } catch (err) {
    if (signal?.aborted) throw err;
    console.warn('[topCoins] CoinGecko недоступен — использую кэш/офлайн-список:', err);
    const cached = loadCachedTopCoins();
    if (cached) {
      return { coins: cached.coins, source: 'cache', savedAt: cached.savedAt, stale: true };
    }
    return { coins: buildFallbackCoins(), source: 'fallback', savedAt: 0, stale: true };
  }
}

// ---------------------------------------------- доступность рынков Binance

/**
 * Доступность USDT-пар: Map<baseAsset, Set<symbol>> по рынкам.
 * spotOk/futuresOk — удалось ли загрузить exchangeInfo соответствующего рынка.
 */
export interface MarketMaps {
  spot: Map<string, Set<string>>;
  futures: Map<string, Set<string>>;
  spotOk: boolean;
  futuresOk: boolean;
}

export interface ResolvedMarkets {
  spot: string | null;
  futures: string | null;
}

function addPair(map: Map<string, Set<string>>, base: string, symbol: string): void {
  let set = map.get(base);
  if (!set) {
    set = new Set<string>();
    map.set(base, set);
  }
  set.add(symbol);
}

function fillSpotMap(rows: SymbolInfo[], map: Map<string, Set<string>>): void {
  for (const s of rows) {
    if (s.status !== 'TRADING' || s.quote !== 'USDT' || !s.base) continue;
    addPair(map, s.base, s.symbol);
  }
}

/**
 * На фьючерсах «дорогие» монеты котируются с ведущими множителями:
 * 1000PEPE, 1MBABYDOGE, 1000000SHIB-стиль. Нормализуем baseAsset,
 * чтобы монета из CoinGecko (PEPE) нашла свою пару.
 */
function normalizeFuturesBase(base: string): string {
  if (base.startsWith('1000000') && base.length > 7) return base.slice(7);
  if (base.startsWith('1000') && base.length > 4) return base.slice(4);
  if (base.startsWith('1M') && base.length > 2) return base.slice(2);
  return base;
}

/**
 * Явная страховка поверх нормализации: coinSymbol → baseAsset на фьючерсах.
 * Покрывает случаи, если у пары неожиданный baseAsset.
 */
const FUTURES_BASE_OVERRIDES: Record<string, string> = {
  SHIB: '1000SHIB', // 1000SHIBUSDT
  PEPE: '1000PEPE', // 1000PEPEUSDT
};

function fillFuturesMap(rows: SymbolInfo[], map: Map<string, Set<string>>): void {
  for (const s of rows) {
    if (s.status !== 'TRADING' || s.quote !== 'USDT' || s.contractType !== 'PERPETUAL' || !s.base) {
      continue;
    }
    addPair(map, s.base, s.symbol);
    const normalized = normalizeFuturesBase(s.base);
    if (normalized !== s.base && normalized !== '') addPair(map, normalized, s.symbol);
  }
  for (const [coinSymbol, futuresBase] of Object.entries(FUTURES_BASE_OVERRIDES)) {
    const set = map.get(futuresBase);
    if (set && !map.has(coinSymbol)) map.set(coinSymbol, set);
  }
}

let marketMapsPromise: Promise<MarketMaps> | null = null;

/**
 * Ленивая загрузка exchangeInfo обоих рынков (по одному разу за сессию).
 * Если недоступен один рынок — возвращаем доступность второго. Если оба —
 * сбрасываем кэш и бросаем (вызывающий покажет ошибку и сможет повторить).
 */
export function getMarketMaps(): Promise<MarketMaps> {
  if (!marketMapsPromise) {
    marketMapsPromise = buildMarketMaps().catch((err: unknown) => {
      marketMapsPromise = null;
      throw err;
    });
  }
  return marketMapsPromise;
}

async function buildMarketMaps(): Promise<MarketMaps> {
  const [spotRes, futuresRes] = await Promise.allSettled([
    fetchExchangeInfo('spot'),
    fetchExchangeInfo('futures'),
  ]);

  const maps: MarketMaps = {
    spot: new Map(),
    futures: new Map(),
    spotOk: false,
    futuresOk: false,
  };

  if (spotRes.status === 'fulfilled') {
    maps.spotOk = true;
    fillSpotMap(spotRes.value, maps.spot);
  } else {
    console.warn('[topCoins] exchangeInfo спота недоступен:', spotRes.reason);
  }
  if (futuresRes.status === 'fulfilled') {
    maps.futuresOk = true;
    fillFuturesMap(futuresRes.value, maps.futures);
  } else {
    console.warn('[topCoins] exchangeInfo фьючерсов недоступен:', futuresRes.reason);
  }

  if (!maps.spotOk && !maps.futuresOk) {
    throw new Error('Binance exchangeInfo недоступен (и спот, и фьючерсы)');
  }
  return maps;
}

/** Выбор пары из набора: предпочитаем «чистую» BASEUSDT, иначе самую короткую. */
function pickSymbol(set: Set<string> | undefined, base: string): string | null {
  if (!set || set.size === 0) return null;
  const preferred = `${base}USDT`;
  if (set.has(preferred)) return preferred;
  let best: string | null = null;
  for (const s of set) {
    if (best === null || s.length < best.length) best = s;
  }
  return best;
}

/** Пары монеты на споте и фьючерсах (null — если USDT-пар нет). */
export function resolveMarkets(
  coin: TopCoin,
  spotMap: Map<string, Set<string>>,
  futuresMap: Map<string, Set<string>>,
): ResolvedMarkets {
  return {
    spot: pickSymbol(spotMap.get(coin.symbol), coin.symbol),
    futures: pickSymbol(futuresMap.get(coin.symbol), coin.symbol),
  };
}
