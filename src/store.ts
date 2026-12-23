import { useEffect, useState, useSyncExternalStore } from "react";
import { defaultSite, MENU_PAGES, mergePages, SITE_VERSION } from "./defaults";
import { supabase } from "./lib/supabase";
import { ensureRemoteSrc } from "./lib/upload";
import type { ArticleBlock, BannerData, Locale, PageContent, Publication, SiteData, SitePages, SplashBackground } from "./types";

type Row = {
  id: string;
  created_at: string;
  sort_order: number;
  type: "link" | "article";
  color: string;
  image: string;
  url: string | null;
  en_enabled: boolean;
  hashtags: string[] | null;
  title_en: string;
  title_ru: string;
  blocks_en: Publication["blocks"]["en"];
  blocks_ru: Publication["blocks"]["ru"];
};

type SettingsRow = {
  id: number;
  banner?: BannerData & { favicon?: string; pages?: SiteData["pages"]; themeColor?: string; splash?: SplashBackground };
  nav?: SiteData["nav"];
  socials?: SiteData["socials"];
  favicon?: string | null;
  pages?: SiteData["pages"];
  /** Колонка theme_color в базе (supabase отдаёт snake_case). */
  theme_color?: string | null;
  /** Старый вариант: внутри banner jsonb. */
  themeColor?: string;
};

export type SyncMode = "live" | "local" | "offline";

export type SyncState = {
  ready: boolean;
  mode: SyncMode;
  error: string | null;
  migrated: boolean;
  /** Есть несохранённые правки панели (ждут кнопки «Сохранить»). */
  dirty: boolean;
};

function loc(en: string, ru: string) {
  return { en, ru };
}

function asBlockList(value: unknown): Publication["blocks"]["en"] {
  return Array.isArray(value) ? (value as Publication["blocks"]["en"]) : [];
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? (value.filter((v) => typeof v === "string") as string[]) : [];
}

function rowToPub(row: Row): Publication {
  return {
    id: row.id,
    createdAt: Number.isFinite(new Date(row.created_at).getTime())
      ? new Date(row.created_at).getTime()
      : 0,
    order: typeof row.sort_order === "number" && Number.isFinite(row.sort_order) ? row.sort_order : 0,
    title: loc(row.title_en ?? "", row.title_ru ?? ""),
    type: row.type === "link" ? "link" : "article",
    color: row.color || "#5A5A5A",
    image: row.image || "",
    url: row.url ?? "",
    hashtags: asStringList(row.hashtags),
    enEnabled: row.en_enabled !== false,
    blocks: { en: asBlockList(row.blocks_en), ru: asBlockList(row.blocks_ru) },
  };
}

function pubToRow(pub: Publication) {
  return {
    id: pub.id,
    created_at: new Date(pub.createdAt).toISOString(),
    sort_order: pub.order,
    type: pub.type,
    color: pub.color,
    image: pub.image,
    url: pub.url ?? "",
    en_enabled: pub.enEnabled,
    hashtags: pub.hashtags,
    title_en: pub.title.en,
    title_ru: pub.title.ru,
    blocks_en: pub.blocks.en,
    blocks_ru: pub.blocks.ru,
  };
}

function isFilledBanner(banner: BannerData | undefined): boolean {
  if (!banner) return false;
  return Boolean(banner.image || banner.title?.en || banner.title?.ru || banner.brand?.en || banner.brand?.ru);
}

function bannerFromRow(raw: SettingsRow["banner"] | undefined, fallback: BannerData): BannerData {
  if (!raw || !isFilledBanner(raw)) return fallback;
  // Тумблер видео: явное поле videoEnabled; для старых записей без него —
  // «в поле video что-то вписано» (пробел/пустая строка = выключено).
  const videoEnabled =
    typeof raw.videoEnabled === "boolean"
      ? raw.videoEnabled
      : typeof raw.video === "string"
        ? raw.video.trim() !== ""
        : (fallback.videoEnabled ?? defaultSite.banner.videoEnabled ?? false);
  return {
    image: raw.image ?? fallback.image,
    video: raw.video ?? fallback.video ?? defaultSite.banner.video,
    videoEnabled,
    copyVisible: raw.copyVisible ?? fallback.copyVisible ?? defaultSite.banner.copyVisible,
    videoAlign: raw.videoAlign ?? fallback.videoAlign ?? defaultSite.banner.videoAlign,
    videoAlignMobile: raw.videoAlignMobile ?? fallback.videoAlignMobile ?? defaultSite.banner.videoAlignMobile,
    brand: raw.brand ?? fallback.brand,
    title: raw.title ?? fallback.title,
    cta: raw.cta ?? fallback.cta,
    url: raw.url ?? fallback.url,
  };
}

function applySettings(base: SiteData, row: SettingsRow | null): SiteData {
  if (!row) return base;
  const b = row.banner;
  const embedded = b && "favicon" in b ? b.favicon : "";
  // pages и themeColor хранятся в столбцах, а для уже развёрнутых баз — внутри
  // banner jsonb (как favicon), поэтому читаем из обоих мест.
  const pages = mergePages(row.pages ?? b?.pages, base.pages);
  const themeColor = row.theme_color ?? row.themeColor ?? b?.themeColor ?? base.themeColor;
  const splash = b?.splash ?? base.splash;
  const nav = Array.isArray(row.nav) && row.nav.length ? row.nav : base.nav;
  const socials = Array.isArray(row.socials) && row.socials.length ? row.socials : base.socials;
  return {
    ...base,
    banner: bannerFromRow(row.banner, base.banner),
    nav,
    socials,
    favicon: row.favicon || embedded || base.favicon || "",
    themeColor: themeColor ?? base.themeColor,
    splash,
    pages,
  };
}

/* ——— кэш последнего удачного ответа Supabase ———
 *
 * Раньше сайт жил только на ответе базы: любой сбой (сеть, холодный старт
 * Supabase, RLS, блокировщик) оставлял стартовое пустое состояние
 * `defaultSite` — пустой баннер, пустая лента, пустое меню. Кэш в
 * localStorage даёт сайту «последнее известное хорошее» содержимое:
 * при первом кадре показывается оно, а свежие данные из Supabase
 * подменяют его, как только база ответила (stale-while-revalidate).
 * Несохранённые правки панели в кэш не пишем — они живут только в памяти
 * сессии и не должны переживать перезагрузку.
 */
const SITE_CACHE_KEY = "lednique-site-cache";

type CachedSite = { v: number; savedAt: number; data: SiteData };

function isValidSiteData(value: unknown): value is SiteData {
  if (!value || typeof value !== "object") return false;
  const d = value as Partial<SiteData>;
  return (
    Array.isArray(d.publications) &&
    Array.isArray(d.nav) &&
    Array.isArray(d.socials) &&
    Boolean(d.banner) &&
    typeof d.banner === "object" &&
    Boolean(d.pages) &&
    typeof d.pages === "object"
  );
}

function readCachedSite(): SiteData | null {
  try {
    const raw = localStorage.getItem(SITE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSite> | null;
    if (!parsed || parsed.v !== SITE_VERSION || !isValidSiteData(parsed.data)) return null;
    // Нормализуем так же, как replaceSite: страницы склеиваем с заводскими,
    // чтобы старый кэш без новых полей не ломал меню.
    return {
      ...defaultSite,
      ...parsed.data,
      version: SITE_VERSION,
      favicon: parsed.data.favicon ?? "",
      // баннер склеиваем по полям: в старом кэше нет, например, video
      banner: {
        ...defaultSite.banner,
        ...parsed.data.banner,
        // ролик: пустая строка — осознанно пустое поле, не подменяем дефолтом
        video: parsed.data.banner?.video ?? defaultSite.banner.video,
      },
      pages: mergePages(parsed.data.pages, defaultSite.pages),
    };
  } catch {
    return null;
  }
}

function writeCachedSite(data: SiteData) {
  try {
    const payload: CachedSite = { v: SITE_VERSION, savedAt: Date.now(), data };
    localStorage.setItem(SITE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* квота localStorage или приватный режим — кэш просто не обновится */
  }
}

/** Есть ли в данных что-то, что стоит показывать (не пустой сайт). */
export function hasSiteContent(data: SiteData): boolean {
  return Boolean(
    data.publications.length ||
      isFilledBanner(data.banner) ||
      data.nav.length ||
      data.socials.length ||
      data.favicon,
  );
}

/** Promise с таймаутом: зависший запрос к Supabase не должен вешать загрузчик навсегда. */
function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: number | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(new Error(`${label} не ответила за ${Math.round(ms / 1000)} с`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });
}

function signature(data: SiteData): string {
  return JSON.stringify({
    favicon: data.favicon,
    themeColor: data.themeColor,
    splash: data.splash,
    pages: data.pages,
    banner: data.banner,
    nav: data.nav,
    socials: data.socials,
    pubs: [...data.publications]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => [p.id, p.createdAt, p.order, p.title, p.color, p.image, p.type, p.url, p.hashtags, p.enEnabled, p.blocks]),
  });
}

const cachedSite = readCachedSite();
let state: SiteData = cachedSite ?? defaultSite;
let sync: SyncState = {
  // С кэшем показываем сайт сразу (свежие данные подменят его в фоне),
  // без кэша ждём первого ответа Supabase — иначе лента «выпрыгивает»
  // пустыми карточками.
  ready: !supabase || Boolean(cachedSite),
  mode: supabase ? "live" : "local",
  error: null,
  migrated: false,
  dirty: false,
};
const listeners = new Set<() => void>();
let realtimeChannel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;

// Сохранение карточки асинхронное (особенно если сначала нужно загрузить
// картинку). Удаление обязано дождаться уже начатого сохранения, иначе поздний
// upsert снова создаст только что удалённую строку.
const publicationWrites = new Map<string, Promise<void>>();

function emit() {
  listeners.forEach((l) => l());
}

function setSync(partial: Partial<SyncState>) {
  sync = { ...sync, ...partial };
  emit();
}

export function getSite(): SiteData {
  return state;
}

export function getSync(): SyncState {
  return sync;
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function replaceSite(next: SiteData) {
  const normalized = {
    ...defaultSite,
    ...next,
    version: SITE_VERSION,
    favicon: next.favicon ?? "",
    // баннер склеиваем по полям: пришедший из базы/кэша объект может не
    // содержать новые поля (например video) — терять заводской дефолт нельзя
    banner: {
      ...defaultSite.banner,
      ...next.banner,
      // пустое поле видео не подменяем дефолтом: включение ролика — тумблер videoEnabled
      video: next.banner?.video ?? defaultSite.banner.video,
    },
    pages: mergePages(next.pages, defaultSite.pages),
  };
  if (signature(normalized) === signature(state) && state !== defaultSite) {
    state = normalized;
    return;
  }
  state = normalized;
  emit();
}

export function setSite(next: SiteData) {
  replaceSite(next);
}

export function patchSite(partial: Partial<SiteData>) {
  replaceSite({ ...state, ...partial });
  // Правки панели больше не сохраняются сами по себе — их публикует в базу
  // кнопка «Сохранить» (saveSiteSettings), поэтому помечаем их как несохранённые.
  setSync({ dirty: true });
}

export function useSite(): SiteData {
  return useSyncExternalStore(subscribe, getSite, () => defaultSite);
}

export function useSiteReady(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => sync.ready,
    () => true,
  );
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(subscribe, getSync, () => sync);
}

export function sortedPublications(data: SiteData = state): Publication[] {
  return [...data.publications].sort((a, b) => {
    const ao = a.order ?? Number.MAX_SAFE_INTEGER;
    const bo = b.order ?? Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return b.createdAt - a.createdAt;
  });
}

export function visiblePublications(data: SiteData, locale: Locale): Publication[] {
  // Порядок задаётся полем order (его меняют кнопки ↑/↓ в панели), поэтому
  // берём уже отсортированный sortedPublications и только фильтруем по языку.
  // Раньше тут стоял повторный .sort по createdAt — он затирал order и
  // перестановка карточек в панели не отображалась на сайте.
  return sortedPublications(data).filter((p) => (locale === "en" ? p.enEnabled : true));
}

export function getPublication(id: string | undefined): Publication | undefined {
  if (!id) return undefined;
  return state.publications.find((p) => p.id === id);
}

async function materializePublication(pub: Publication): Promise<Publication> {
  // Одна и та же картинка в английской и русской версии должна получить один
  // путь на сервере, поэтому загрузку кешируем по исходному data: URL.
  const uploads = new Map<string, Promise<string>>();
  const uploadOnce = (src: string, folder: string) => {
    const cached = uploads.get(src);
    if (cached) return cached;
    const started = ensureRemoteSrc(src, folder);
    uploads.set(src, started);
    return started;
  };

  const materializeBlocks = (blocks: Publication["blocks"]["en"]) =>
    Promise.all(
      blocks.map(async (block) =>
        block.type === "image" ? { ...block, src: await uploadOnce(block.src, "article") } : block,
      ),
    );

  const [image, en, ru] = await Promise.all([
    uploadOnce(pub.image, "cards"),
    materializeBlocks(pub.blocks.en),
    materializeBlocks(pub.blocks.ru),
  ]);
  return { ...pub, image, blocks: { en, ru } };
}

async function materializePageContent(content: PageContent): Promise<PageContent> {
  const uploads = new Map<string, Promise<string>>();
  const uploadOnce = (src: string) => {
    if (!src) return Promise.resolve(src);
    const cached = uploads.get(src);
    if (cached) return cached;
    const started = ensureRemoteSrc(src, "article");
    uploads.set(src, started);
    return started;
  };
  const materializeBlocks = (blocks: ArticleBlock[]) =>
    Promise.all(blocks.map(async (block) => (block.type === "image" ? { ...block, src: await uploadOnce(block.src) } : block)));
  const [en, ru] = await Promise.all([materializeBlocks(content.en ?? []), materializeBlocks(content.ru ?? [])]);
  return { ...content, en, ru };
}

async function persistSettings() {
  if (!supabase) return;
  // favicon, pages и themeColor кладём и в отдельные столбцы, и внутрь banner
  // jsonb — так данные доживут до повторного запуска schema.sql на старой базе.
  const banner = {
    ...state.banner,
    ...(state.favicon ? { favicon: state.favicon } : {}),
    pages: state.pages,
    themeColor: state.themeColor,
    splash: state.splash,
  };
  const payload = {
    id: 1,
    banner,
    nav: state.nav,
    socials: state.socials,
    favicon: state.favicon ?? "",
    pages: state.pages,
    // Колонка называется theme_color — supabase-js не переименовывает ключи,
    // поэтому раньше этот апсерт всегда падал и цвет статус-бара не попадал
    // в отдельный столбец (оставался только внутри banner jsonb).
    theme_color: state.themeColor,
  };
  const first = await supabase.from("site_settings").upsert(payload);
  if (!first.error) {
    setSync({ error: null, mode: "live" });
    writeCachedSite(state);
    return;
  }
  const fallback = await supabase.from("site_settings").upsert({
    id: 1,
    banner,
    nav: state.nav,
    socials: state.socials,
  });
  if (fallback.error) {
    setSync({ error: fallback.error.message, mode: "offline" });
    return;
  }
  setSync({ error: null, mode: "live" });
  writeCachedSite(state);
}

/**
 * Единственная кнопка сохранения настроек сайта (баннер, кнопки, меню,
 * фавикон, цвет статус-бара): загружает в Storage ещё не загруженные
 * изображения и публикует все настройки в Supabase одним апсертом.
 */
export async function saveSiteSettings(): Promise<boolean> {
  if (!supabase) {
    // Без базы сохранять нечего — правки живут только в памяти этой сессии.
    setSync({ dirty: false, mode: "local" });
    return true;
  }
  const [bannerImage, favicon, socials, pageEntries, splashImage] = await Promise.all([
    ensureRemoteSrc(state.banner.image, "banner"),
    ensureRemoteSrc(state.favicon, "favicon"),
    Promise.all(
      state.socials.map(async (s) => ({ ...s, image: await ensureRemoteSrc(s.image, "socials") })),
    ),
    Promise.all(
      MENU_PAGES.map(async (p) => [p.key, await materializePageContent(state.pages[p.key])] as const),
    ),
    ensureRemoteSrc(state.splash.image, "banner"),
  ]);
  const pages = Object.fromEntries(pageEntries) as SitePages;
  replaceSite({
    ...state,
    banner: { ...state.banner, image: bannerImage },
    splash: { ...state.splash, image: splashImage },
    favicon,
    socials,
    pages,
  });
  await persistSettings();
  const ok = sync.mode !== "offline";
  if (ok) setSync({ dirty: false });
  return ok;
}

async function persistPublication(pub: Publication) {
  if (!supabase) return;
  const readyPub = await materializePublication(pub);
  if (readyPub.image !== pub.image || readyPub.blocks !== pub.blocks) {
    replaceSite({
      ...state,
      publications: state.publications.map((p) => (p.id === readyPub.id ? readyPub : p)),
    });
  }
  const { error } = await supabase.from("publications").upsert(pubToRow(readyPub));
  if (error) throw error;
  setSync({ error: null, mode: "live" });
  writeCachedSite(state);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error || "Неизвестная ошибка");
}

/**
 * Записи одной карточки выполняем последовательно. Это не только сохраняет
 * последние правки, но и даёт removePublication возможность поставить DELETE
 * строго после уже отправленного UPSERT.
 */
function queuePublicationWrite(pub: Publication) {
  const previous = publicationWrites.get(pub.id) ?? Promise.resolve();
  const task = previous.catch(() => undefined).then(() => persistPublication(pub));
  publicationWrites.set(pub.id, task);
  void task
    .catch((error: unknown) => {
      setSync({ error: errorMessage(error), mode: "offline" });
    })
    .finally(() => {
      if (publicationWrites.get(pub.id) === task) publicationWrites.delete(pub.id);
    });
}

export function savePublication(pub: Publication) {
  const exists = state.publications.some((p) => p.id === pub.id);
  if (exists) {
    replaceSite({
      ...state,
      publications: state.publications.map((p) => (p.id === pub.id ? pub : p)),
    });
  } else {
    const min = state.publications.reduce((m, p) => Math.min(m, p.order ?? 0), 0);
    const next = { ...pub, order: min - 1 };
    replaceSite({
      ...state,
      publications: [next, ...state.publications],
    });
    queuePublicationWrite(next);
    return;
  }
  queuePublicationWrite(pub);
}

/**
 * Удаляет карточку в Supabase. База — единственный источник правды, поэтому
 * локальное состояние меняем только после подтверждённого DELETE. Если база не
 * ответила, карточка остаётся в ленте (она по-прежнему есть в базе).
 */
export async function removePublication(id: string): Promise<boolean> {
  if (!supabase) {
    replaceSite({ ...state, publications: state.publications.filter((p) => p.id !== id) });
    return true;
  }

  try {
    // Если сохранение (или загрузка картинки перед ним) уже началось, DELETE
    // должен уйти после него. Иначе запоздалый upsert воскресит карточку.
    await publicationWrites.get(id)?.catch(() => undefined);

    const { data, error } = await supabase.from("publications").delete().eq("id", id).select("id");
    if (error) throw error;

    // При запрете DELETE через RLS PostgREST иногда отвечает без ошибки, но не
    // меняет ни одной строки. Проверяем, что строка действительно исчезла.
    if (!data?.some((row) => row.id === id)) {
      const check = await supabase.from("publications").select("id").eq("id", id).maybeSingle();
      if (check.error) throw check.error;
      if (check.data) throw new Error("База данных не подтвердила удаление публикации");
    }

    replaceSite({ ...state, publications: state.publications.filter((p) => p.id !== id) });
    setSync({ error: null, mode: "live" });
    writeCachedSite(state);
    return true;
  } catch (error) {
    setSync({ error: errorMessage(error), mode: "offline" });
    return false;
  }
}

export function movePublication(id: string, dir: -1 | 1) {
  const pubs = sortedPublications();
  const i = pubs.findIndex((p) => p.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= pubs.length) return;
  const next = [...pubs];
  const [item] = next.splice(i, 1);
  next.splice(j, 0, item);
  const mapped = next.map((p, index) => ({ ...p, order: index }));
  replaceSite({ ...state, publications: mapped });
  writeCachedSite(state);
  if (supabase) {
    void Promise.all(mapped.map((p) => supabase!.from("publications").update({ sort_order: p.order }).eq("id", p.id)));
  }
}

type RemoteResult = {
  settings: SettingsRow | null;
  pubs: Row[];
  settingsError: string | null;
  pubsError: string | null;
  /** Ошибка, только если не ответила ни одна часть. */
  error: string | null;
};

const FETCH_TIMEOUT_MS = 8000;
const FETCH_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** Один запрос к базе: никогда не бросает, таймаут превращается в ошибку. */
async function fetchRemoteOnce(): Promise<RemoteResult> {
  if (!supabase) return { settings: null, pubs: [], settingsError: null, pubsError: null, error: null };
  // PostgrestBuilder — thenable, а не настоящий Promise, поэтому оборачиваем
  // запросы в async-функции: await внутри них разворачивает билдер в ответ.
  const [settingsRes, pubsRes] = await Promise.all([
    withTimeout(
      (async () => supabase.from("site_settings").select("*").eq("id", 1).maybeSingle())(),
      FETCH_TIMEOUT_MS,
      "Настройки",
    ).catch((e: unknown) => ({ data: null, error: { message: errorMessage(e) } as { message: string } })),
    withTimeout(
      (async () => supabase.from("publications").select("*").order("created_at", { ascending: false }))(),
      FETCH_TIMEOUT_MS,
      "Публикации",
    ).catch((e: unknown) => ({ data: null, error: { message: errorMessage(e) } as { message: string } })),
  ]);
  const settingsError = settingsRes.error?.message ?? null;
  const pubsError = pubsRes.error?.message ?? null;
  return {
    settings: (settingsRes.data as SettingsRow | null) ?? null,
    pubs: (pubsRes.data as Row[] | null) ?? [],
    settingsError,
    pubsError,
    error: settingsError && pubsError ? settingsError : null,
  };
}

/**
 * Загрузка из Supabase с повторами: временный сбой (сеть, холодный старт,
 * 502, лимит) не должен оставлять сайт пустым. Повторяем, пока не ответит
 * хотя бы одна часть; если ответила только одна — берём её, а вторую часть
 * оставляем из кэша/текущего состояния, а не затираем пустым.
 */
async function fetchRemote(): Promise<RemoteResult> {
  let last: RemoteResult = { settings: null, pubs: [], settingsError: null, pubsError: null, error: null };
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(800 * 2 ** (attempt - 1));
    last = await fetchRemoteOnce();
    if (!last.error) return last;
  }
  return last;
}

function remoteHasContent(settings: SettingsRow | null, pubs: Row[]): boolean {
  return (
    pubs.length > 0 ||
    isFilledBanner(settings?.banner) ||
    Boolean(settings?.favicon) ||
    Boolean(settings?.nav?.length) ||
    Boolean(settings?.socials?.length)
  );
}

function safeRowToPub(row: Row): Publication | null {
  try {
    if (!row || typeof row.id !== "string" || !row.id) return null;
    return rowToPub(row);
  } catch {
    return null;
  }
}

/**
 * Применяет ответ Supabase к состоянию. Возвращает true, если данные применены.
 * Полностью пустой ответ при непустом текущем сайте — почти всегда сбой
 * (RLS вернул пусто, база не ответила как надо), а не намеренное удаление
 * всего содержимого одним махом: в этом случае сайт не трогаем.
 */
function applyRemote(settings: SettingsRow | null, pubs: Row[], base: SiteData): boolean {
  if (!remoteHasContent(settings, pubs) && hasSiteContent(state)) {
    setSync({
      ready: true,
      mode: "offline",
      error: "База вернула пустой ответ — показываем последние сохранённые данные",
    });
    return false;
  }
  const next = {
    ...applySettings(base, settings),
    publications: pubs.map(safeRowToPub).filter((p): p is Publication => Boolean(p)),
  };
  replaceSite(next);
  writeCachedSite(state);
  return true;
}

export async function hydrateFromSupabase() {
  if (!supabase) {
    setSync({ ready: true, mode: "local", error: null });
    return;
  }

  try {
    const { settings, pubs, settingsError, pubsError, error } = await fetchRemote();

    // Пока шёл запрос, в панели могли появиться несохранённые правки —
    // их ответ базы затирать нельзя.
    if (sync.dirty) {
      setSync({ ready: true });
      return;
    }

    if (error) {
      // Не ответила ни одна часть: показываем кэш (или пустое состояние при
      // первом визите), но не затираем его пустым ответом.
      setSync({ ready: true, mode: "offline", error, migrated: false });
      return;
    }

    // Частичный отказ: одну часть берём из базы, вторую — из текущего
    // состояния, чтобы сбой настроек не стирал ленту и наоборот.
    if (settingsError || pubsError) {
      const next = {
        ...applySettings(settingsError ? state : defaultSite, settingsError ? null : settings),
        publications: pubsError ? state.publications : pubs.map(safeRowToPub).filter((p): p is Publication => Boolean(p)),
      };
      replaceSite(next);
      writeCachedSite(state);
      setSync({ ready: true, mode: "offline", error: settingsError || pubsError, migrated: false });
      return;
    }

    // База — единственный источник правды: ничего не публикуем в Supabase
    // автоматически. Данные меняются только кнопкой «Сохранить» и кнопкой
    // «Удалить» в панели управления.
    if (applyRemote(settings, pubs, defaultSite)) {
      setSync({ ready: true, mode: "live", error: null, migrated: false });
    }
  } catch (e) {
    // Никогда не оставляем сайт в вечной загрузке: даже неожиданное
    // исключение переводит его в офлайн с кэшем.
    setSync({ ready: true, mode: "offline", error: errorMessage(e), migrated: false });
  }
}

export async function refreshFromSupabase() {
  if (!supabase || !sync.ready) return;
  // В панели есть несохранённые правки — не затираем их данными с сервера.
  if (sync.dirty) return;
  try {
    const { settings, pubs, settingsError, pubsError, error } = await fetchRemote();
    if (sync.dirty) return;
    if (error) {
      setSync({ error, mode: "offline" });
      return;
    }
    if (settingsError || pubsError) {
      const next = {
        ...applySettings(state, settingsError ? null : settings),
        publications: pubsError ? state.publications : pubs.map(safeRowToPub).filter((p): p is Publication => Boolean(p)),
      };
      replaceSite(next);
      writeCachedSite(state);
      setSync({ error: settingsError || pubsError, mode: "offline" });
      return;
    }
    if (applyRemote(settings, pubs, state)) {
      setSync({ error: null, mode: "live" });
    }
  } catch (e) {
    setSync({ error: errorMessage(e), mode: "offline" });
  }
}

/** Ручной повтор загрузки (кнопка на экране ошибки / в офлайн-плашке). */
export function retrySiteLoad(): void {
  if (!supabase) return;
  void hydrateFromSupabase().then(() => {
    subscribeRealtime();
  });
}

function subscribeRealtime() {
  const client = supabase;
  if (!client) return () => undefined;
  // Одна подписка на приложение: повторный вызов сначала снимает старую,
  // иначе после ручного повтора загрузки события приходили бы дважды.
  if (realtimeChannel) {
    void client.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
  const channel = client
    .channel("lednique-live")
    .on("postgres_changes", { event: "*", schema: "public", table: "site_settings" }, (payload) => {
      const row = (payload.new || payload.old) as SettingsRow | null;
      if (payload.eventType === "DELETE" || !row) return;
      // Пока в панели есть несохранённые правки, они имеют приоритет над
      // изменениями с других устройств.
      if (sync.dirty) return;
      replaceSite(applySettings(state, row));
      writeCachedSite(state);
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "publications" }, (payload) => {
      if (payload.eventType === "DELETE") {
        const id = (payload.old as { id?: string } | null)?.id;
        if (!id) return;
        replaceSite({ ...state, publications: state.publications.filter((p) => p.id !== id) });
        writeCachedSite(state);
        return;
      }
      const row = payload.new as Row | null;
      if (!row?.id) return;
      const pub = safeRowToPub(row);
      if (!pub) return;
      const exists = state.publications.some((p) => p.id === pub.id);
      replaceSite({
        ...state,
        publications: exists ? state.publications.map((p) => (p.id === pub.id ? pub : p)) : [pub, ...state.publications],
      });
      writeCachedSite(state);
    })
    .subscribe((status) => {
      // Realtime упал (сеть, лимит подключений): не ждём молча — один раз
      // перечитываем базу обычным запросом, чтобы лента не устаревала.
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        void refreshFromSupabase();
      }
    });
  realtimeChannel = channel;
  return () => {
    void client.removeChannel(channel);
    if (realtimeChannel === channel) realtimeChannel = null;
  };
}

export function useHydrateSite() {
  useEffect(() => {
    let cancelled = false;
    let stopRealtime = () => undefined as void;
    let retryTimer: number | undefined;
    let attempts = 0;
    const MAX_ATTEMPTS = 5;

    const run = async () => {
      await hydrateFromSupabase();
      if (cancelled) return;
      stopRealtime = subscribeRealtime();
      // Неудачная загрузка без кэша: пробуем ещё раз с паузой, пока сеть
      // не вернётся. С кэшем сайт уже виден — повтор идёт в фоне.
      if (sync.mode === "offline" && attempts < MAX_ATTEMPTS) {
        attempts += 1;
        const delay = Math.min(2000 * 2 ** (attempts - 1), 15000);
        retryTimer = window.setTimeout(() => {
          if (!cancelled) void run();
        }, delay);
      }
    };

    void run();

    // Сеть вернулась — повторяем сразу, не дожидаясь таймера.
    const onOnline = () => {
      attempts = 0;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (!cancelled) void run();
    };
    window.addEventListener("online", onOnline);

    // Данные обновляются через realtime-подписку Supabase, поэтому больше не
    // принуждаем страницу к повторной загрузке при возврате во вкладку или при
    // фокусе окна: это выглядело как «сайт перезапускается».
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      window.removeEventListener("online", onOnline);
      stopRealtime();
    };
  }, []);
}

export function useBrandAssets() {
  const data = useSite();
  useEffect(() => {
    const href = data.favicon || "/favicon.svg";
    // apple-touch-icon сюда не входит намеренно: иконка приложения для iOS —
    // это статичные непрозрачные PNG из public/ (см. index.html). Фавиконка из
    // панели управления отвечает только за вкладку браузера, а SVG/прозрачный
    // PNG в роли иконки «На экран Домой» на iOS не работает.
    // Свою фавиконку из панели ставим одной ссылкой, а размерные PNG-запасные
    // варианты из index.html убираем — иначе браузер мог бы взять их вместо
    // загруженной картинки. Без своей фавиконки оставляем всё как в разметке.
    const custom = Boolean(data.favicon);
    for (const stale of document.head.querySelectorAll<HTMLLinkElement>(
      'link[rel="icon"][sizes], link[rel="shortcut icon"]',
    )) {
      if (custom) stale.remove();
    }

    let link = document.head.querySelector<HTMLLinkElement>('link[rel="icon"]:not([sizes])');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = href;
    if (href.startsWith("data:image/png") || href.endsWith(".png")) link.type = "image/png";
    else if (href.startsWith("data:image/svg") || href.endsWith(".svg")) link.type = "image/svg+xml";
    else if (href.startsWith("data:image/jpeg") || href.endsWith(".jpg") || href.endsWith(".jpeg")) link.type = "image/jpeg";
    else link.removeAttribute("type");
  }, [data.favicon]);
}

function setMeta(name: string, content: string) {
  let meta = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = name;
    document.head.appendChild(meta);
  }
  meta.content = content;
}

/**
 * Цвет статус-бара / панели вкладок.
 *
 * Статус-бар всегда остаётся непрозрачно чёрным: на мобильном карточки не
 * должны быть видны под системной областью во время прокрутки, а в
 * компьютерных браузерах панель вкладок по замыслу чёрная. Safe-area
 * дополнительно закрывается элементом .status-bar-fill.
 */
export function useThemeColor() {
  useEffect(() => {
    const apply = () => {
      // Верхняя системная область должна быть непрозрачно чёрной: иначе
      // при прокрутке карточки могут просачиваться под статус-бар.
      setMeta("theme-color", "#000000");
      setMeta("msapplication-navbutton-color", "#000000");
      document.documentElement.style.setProperty("--status-bar", "#000000");
      // Не используем black-translucent: на iOS он делает системную область
      // прозрачной, и при прокрутке через неё проглядывает контент.
      setMeta("apple-mobile-web-app-status-bar-style", "black");
    };

    apply();
    return undefined;
  }, []);
}

/* ——— фон экрана загрузки (Splash Screen) ——— */

const SPLASH_CACHE_KEY = "lednique-splash-bg";

function readCachedSplash(): SplashBackground | null {
  try {
    const raw = localStorage.getItem(SPLASH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SplashBackground>;
    if (parsed && (parsed.type === "color" || parsed.type === "image")) {
      return { type: parsed.type, color: parsed.color || "#000000", image: parsed.image || "" };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Фон Splash Screen. Экран загрузки показывается до того, как данные сайта
 * подтянутся из Supabase, поэтому при первом кадре фон читается из маленького
 * локального кэша (последний сохранённый вариант), а после загрузки данных —
 * из настроек панели. data:-картинки в кэш не пишем, чтобы не раздувать
 * localStorage несохранённым файлом.
 */
export function useSplashBackground(): SplashBackground {
  const data = useSite();
  const ready = useSiteReady();
  const [cached] = useState<SplashBackground | null>(readCachedSplash);

  useEffect(() => {
    // Кэш обновляем только после загрузки настроек: пока данные не готовы,
    // data.splash — это заводской дефолт, и он затирал бы сохранённый фон.
    if (!ready) return;
    try {
      const img = data.splash.image || "";
      const safe = img.startsWith("data:") ? { ...data.splash, image: "" } : data.splash;
      localStorage.setItem(SPLASH_CACHE_KEY, JSON.stringify(safe));
    } catch {
      /* ignore */
    }
  }, [ready, data.splash]);

  return ready ? data.splash : cached ?? data.splash;
}
