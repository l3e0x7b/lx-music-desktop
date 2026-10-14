import { markRaw } from '@common/utils/vueTools'
import music from '@renderer/utils/musicSdk'
import { toNewMusicInfo, formatPlayTime } from '@renderer/utils'
import { simplify } from '@renderer/utils/simplify-chinese-main'
import { similar } from '@common/utils/common'
import {
  findArtistCandidates,
  getArtistDiscography,
  groupTracks,
  cancelAllRefills,
  type MbzArtist,
  type MbzCandidate,
  type MbzGroupFull,
  type MbzRangeResult,
} from '@renderer/utils/musicBrainz'
import { addHistoryWord, setSearchText } from '../action'
import { listInfo, searchState, reset, artistChoiceState, matchChoiceState, type MbzMatchChoiceItem } from './state'

const pageLimit = 30
const matchTimeout = 8000
const matchThreshold = 0.6
/** 匹配失败后尝试的同曲跨版本变体上限（同一录音在其他版本中的标题/署名变体，见 collectVariants） */
const maxMatchVariants = 4
// 诊断日志开关：仅开发环境输出。常量须定义在本模块内（DefinePlugin 文本替换 + 同模块作用域内
// 常量折叠），生产包经 terser 摇树移除各调用点，日志字符串不进入生产包；跨模块共享常量无法折叠
const isDebug = process.env.NODE_ENV === 'development'
/** 艺术家缓存上限（超出淘汰最早插入项） */
const ARTIST_CACHE_MAX = 100
/** 平台匹配结果缓存上限 */
const MATCH_CACHE_MAX = 500
/** 未收录艺人的负缓存 TTL（短时有效，避免反复搜索同一未收录艺人时重复 /artist 请求） */
const ARTIST_NEGATIVE_TTL_MS = 10 * 60 * 1000
/** 艺术家候选正缓存 TTL（与负缓存一致：MB 数据变更后避免长会话内长期使用陈旧候选） */
const ARTIST_CACHE_TTL_MS = 10 * 60 * 1000

const abortError = () => new DOMException('The operation was aborted', 'AbortError')

/** 艺术家候选缓存：`关键词 → { 候选数组, 缓存时间 }`（含 rank，重名判定用；超出上限淘汰最早插入项） */
const artistCandidatesCache = new Map<string, { candidates: MbzArtist[], at: number }>()
/** 用户已选艺术家记忆：`关键词 → artistId`（同词二次搜索不再弹选择器） */
const chosenArtistCache = new Map<string, string>()
/** 播放时匹配结果缓存：`${source}__${candidate.key}` → 平台曲目信息（key 含版本 id，版本切换后独立匹配） */
const matchCache = new Map<string, LX.Music.MusicInfo>()
/** 进行中的匹配任务（并发去重） */
const pendingMatch = new Map<string, Promise<LX.Music.MusicInfo | null>>()
/** 最近一次搜索的作品集数据（展开/版本切换/播放匹配的数据源；新搜索或清空时替换/清空） */
let lastResult: MbzRangeResult | null = null
/** 最近一次搜索的 key（与 listInfo.key 绑定；防止清空/新搜索后旧数据仍被 findCandidate/buildGroupTracks 使用） */
let lastResultKey: string | null = null
/** 最近一次搜索的源（构建展开曲目行时写入 MusicInfo.source） */
let lastSource: LX.OnlineSource = 'kw'
/** 进行中的艺术家查询（并发去重：同一关键词快速连搜只发一次 /artist 请求） */
const pendingArtist = new Map<string, Promise<MbzArtist[] | null>>()
/** 未命中负缓存：`关键词 → 最近查询时间`（避免反复搜索未收录艺人重复打 MB /artist） */
const artistNegativeCache = new Map<string, number>()

/** 当前搜索的中断控制器：新搜索或组件卸载（切换页面/取消勾选）时中止前一个，停止 MB 拉取与结果缓存 */
let currentSearchController: AbortController | null = null
/** 重进搜索页补武装补拉的控制器：abortSearch/search('') 时一并中止，停止 store 刷新 */
let ensureRefillController: AbortController | null = null

/**
 * 打开艺术家选择下拉（重名候选）：写入 artistChoiceState，等待 UI 端 resolveArtistChoice 结算
 * @returns 用户选择的艺术家；null=用户取消（外部点击关闭弹窗）
 */
const openArtistChoice = async(candidates: MbzArtist[]): Promise<MbzArtist | null> => {
  return new Promise(resolve => {
    artistChoiceState.candidates = candidates
    artistChoiceState.resolve = resolve
    artistChoiceState.visible = true
  })
}

/** 关闭艺术家选择下拉并返回结果（artist=null 表示取消） */
export const resolveArtistChoice = (artist: MbzArtist | null) => {
  if (!artistChoiceState.visible) return
  artistChoiceState.visible = false
  artistChoiceState.resolve?.(artist)
  artistChoiceState.resolve = null
  artistChoiceState.candidates = []
}

/** 关闭艺术家选择下拉（取消）：新搜索/清空搜索框/中止时调用，避免旧 promise 悬挂与弹窗残留 */
export const closeArtistChoice = () => {
  resolveArtistChoice(null)
}

/** 中止当前 mbz 搜索（组件卸载时调用；中止后不更新 UI、不写缓存）。
 * mbz 模式结束（取消勾选/切源到全部/切类型）时同时停止后台自动补拉循环与补武装刷新 */
export const abortSearch = () => {
  closeArtistChoice()
  closeMatchChoice()
  currentSearchController?.abort()
  ensureRefillController?.abort()
  cancelAllRefills()
}

/**
 * 重进搜索页且上次搜索结果不完整（partialFailed）时，重新武装自动补拉循环并刷新状态：
 * 重读缓存（命中零请求；未缓存则触发一次网络重拉，交由补拉循环补全）；
 * 补拉完成后经 refilled 信号重读缓存收敛叹号/列表/summary（复用 searchKey 守卫）。
 * 中止（abortSearch/新的 ensureRefill）或搜索状态变化（新搜索/清空）后不再刷新 store
 */
export const ensureRefill = async(): Promise<void> => {
  const artistId = searchState.artistMbid
  if (!artistId) return
  ensureRefillController?.abort()
  const controller = new AbortController()
  ensureRefillController = controller
  const key = searchState.searchKey
  const result = await getArtistDiscography(artistId, undefined, controller.signal).catch(() => null)
  if (controller.signal.aborted || ensureRefillController !== controller || !result) return
  if (searchState.searchKey != key) return
  searchState.partialFailed = result.failedPages > 0 || result.failedOrphans > 0
  if (!searchState.partialFailed) {
    // 缓存已完整（此前补拉完成于组件卸载后，叹号未收敛）：收敛叹号并刷新列表/summary
    if (lastResultKey === listInfo.key && lastResult !== result) {
      lastResult = result
      searchState.groupTotal = result.groupTotal
      listInfo.list = result.groups.map(group => toMbzGroupMusicInfo(group, lastSource))
    }
    return
  }
  // 不完整：startRefillLoop 已由 getArtistDiscography 重新武装（refilled 字段）；挂完成回调
  void result.refilled.then(async() => {
    if (controller.signal.aborted || ensureRefillController !== controller) return
    if (searchState.searchKey != key) return
    const fresh = await getArtistDiscography(artistId, undefined, controller.signal).catch(() => null)
    if (controller.signal.aborted || ensureRefillController !== controller || !fresh) return
    if (searchState.searchKey != key) return
    searchState.partialFailed = fresh.failedPages > 0 || fresh.failedOrphans > 0
    if (lastResultKey !== listInfo.key) return
    lastResult = fresh
    searchState.groupTotal = fresh.groupTotal
    listInfo.list = fresh.groups.map(group => toMbzGroupMusicInfo(group, lastSource))
  })
}

const intervalToSecond = (interval: string | null | undefined): number => {
  if (!interval) return 0
  const intvArr = interval.split(':')
  let intv = 0
  let unit = 1
  while (intvArr.length) {
    intv += parseInt(intvArr.pop() ?? '0') * unit
    unit *= 60
  }
  return intv
}

const filterStr = (str: any) => {
  return simplify(String(str ?? '')).replace(/\s|'|\.|,|，|&|"|、|\(|\)|（|）|`|~|-|<|>|\||\/|\]|\[|!|！/g, '')
}

const singersRxp = /、|&|;|；|\/|,|，|\|| feat\.|ft\./gi

const getSingerNames = (str: any): string[] => {
  return String(str ?? '').split(singersRxp).map(s => filterStr(s).toLowerCase()).filter(Boolean)
}

const hasChinese = (str: string) => /[\u4e00-\u9fff]/.test(str)

const scoreMatch = (item: any, candidate: MbzCandidate): number => {
  const songName = filterStr(item?.name).toLowerCase()
  const candName = filterStr(candidate.title).toLowerCase()
  if (!songName || !candName) return -1
  let nameScore
  if (songName == candName || songName.includes(candName) || candName.includes(songName)) {
    nameScore = 1
  } else {
    const sim = similar(songName, candName)
    if (sim < 0.5) return -1
    nameScore = sim
  }

  const candSingers = candidate.artists.map((s: string) => filterStr(s).toLowerCase()).filter(Boolean)
  const songSingers = getSingerNames(item?.singer)
  const primarySinger = candSingers[0]
  // 主歌手（专辑艺术家）未出现在平台曲目的歌手中：直接排除，避免匹配到合唱/翻唱版本
  const primaryHit = primarySinger && songSingers.some(singer => singer == primarySinger || singer.includes(primarySinger) || primarySinger.includes(singer))
  if (!primaryHit) return -1
  let singerScore = 0
  for (const cand of candSingers) {
    for (const singer of songSingers) {
      if (singer == cand || singer.includes(cand) || cand.includes(singer)) {
        singerScore = Math.max(singerScore, 1)
      } else {
        singerScore = Math.max(singerScore, similar(singer, cand) * 0.5)
      }
    }
  }

  let score = nameScore * 0.7 + singerScore * 0.3
  const duration = item?._interval ?? intervalToSecond(item?.interval)
  if (duration && candidate.duration && Math.abs(duration * 1000 - candidate.duration) <= 3000) {
    score += 0.2
  }
  return score
}

const findBestMatch = (items: any[], candidate: MbzCandidate): any => {
  let best: any = null
  let bestScore = 0
  for (const item of items) {
    const score = scoreMatch(item, candidate)
    if (score < 0) continue
    if (score > bestScore || (score == bestScore && hasChinese(item?.singer) && !hasChinese(best?.singer))) {
      best = item
      bestScore = score
    }
  }
  return bestScore >= matchThreshold ? best : null
}

/** 单次平台查询匹配：以传入候选的标题/署名构造搜索词并评分，返回首个达标的平台曲目 */
const searchOnce = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<LX.Music.MusicInfo | null> => {
  const query = `${candidate.title} ${candidate.artists[0] || ''}`.trim()
  // 平台 musicSearch SDK 无取消句柄：超时后仅放弃结果（searchTask 后台继续跑至平台自身超时）。
  // 残余请求为每个失败匹配 1 个，占用平台 API 额度有限，可接受。
  const searchTask = music[source].musicSearch.search(query, 1, pageLimit).catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      searchTask,
      new Promise(resolve => { timer = setTimeout(() => { resolve(null) }, matchTimeout) }),
    ])
    if (!result?.list?.length) return null
    const match = findBestMatch(result.list, candidate)
    if (!match) return null
    return markRaw(toNewMusicInfo(match))
  } catch (error) {
    isDebug && console.log(error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 收集同一作品集其他版本中同一录音（recording MBID 相同）的标题/署名变体：
 * 版本本地化差异（如日文版日文原名 / TW 版中文译名）是非简体中文标题匹配失败的主因，
 * 变体与原曲为同一录音（同一首歌），不会引入翻唱/他人同名曲；
 * 每个变体为完整候选（含各版本 artist-credit 署名），独立走 searchOnce 时歌手硬门槛同等生效
 */
const collectVariants = (candidate: MbzCandidate): MbzCandidate[] => {
  // 与 findCandidate 同守卫：旧搜索结果（清空/新搜索后 lastResult 未同步）不产出变体
  if (lastResultKey !== listInfo.key) return []
  const group = lastResult?.groups.find(item => item.id == candidate.mbzGroupId)
  if (!group) return []
  const seen = new Set([filterStr(candidate.title).toLowerCase()])
  const chinese: MbzCandidate[] = []
  const others: MbzCandidate[] = []
  for (const release of group.releases) {
    // 当前版本的标题已先行尝试（matchCandidate 原路径），变体只取其他版本
    if (release.id == candidate.releaseMbid) continue
    for (const track of groupTracks(group, release.id)) {
      if (track.mbid != candidate.mbid) continue
      const key = filterStr(track.title).toLowerCase()
      if (!key || seen.has(key)) continue
      seen.add(key)
      // 含汉字标题优先（中文平台多以汉字名收录），其余保持版本序
      ;(hasChinese(track.title) ? chinese : others).push(track)
    }
  }
  return [...chinese, ...others].slice(0, maxMatchVariants)
}

const matchCandidate = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<LX.Music.MusicInfo | null> => {
  const match = await searchOnce(candidate, source)
  if (match) return match
  // 原版本标题未命中：依次尝试同曲跨版本变体，任一命中即返回；
  // 结果落在原 candidate key 下（matchOnPlay 缓存语义不变，播放/下载/加歌单链路自动全部受益）
  for (const variant of collectVariants(candidate)) {
    const result = await searchOnce(variant, source)
    if (result) return result
  }
  return null
}

/** 版本选择候选加载序号：异步填充前校验序号未变（防止操作其他曲目时回填旧候选） */
let matchChoiceSeq = 0

/** 匹配缓存写入（LRU 淘汰）：播放弹窗选择与自动匹配（批量）共用，保证两条路径结果一致 */
const setMatchCache = (key: string, musicInfo: LX.Music.MusicInfo) => {
  matchCache.set(key, musicInfo)
  if (matchCache.size > MATCH_CACHE_MAX) {
    const oldest = matchCache.keys().next().value
    if (oldest) matchCache.delete(oldest)
  }
}

/**
 * 版本候选搜索页大小（按平台，实测 2026-10-13，两错配 case《大人的世界》/《就这样吗》）：
 * - tx：服务端上限约 50（实测 100 时返回空结果）；跨专辑条目 grp 归并 → handleResult 附加 grpList 展开
 * - kw：rn=30 时正确专辑版本可被挤出前 30（rn=100 时返回第 1）
 * - kg：100 可用且排序稳定（30/100 的 top3 一致）；Grp 归并与 tx 同构 → handleResult 附加 grpList 展开
 * - mg：30 请求即返回约 40 条、正确版本均排第 1，无需调大
 * - wy：服务端页大小封顶 20（请求 30/100 均只返回 20）、正确版本排第 1，调大无效
 * 未列平台沿用 pageLimit，避免未验证的大页请求风险
 */
const candidateSearchLimit: Partial<Record<LX.OnlineSource, number>> = {
  tx: 50,
  kw: 100,
  kg: 100,
}

/**
 * 以候选标题/主歌手在目标平台搜索，按匹配评分降序返回候选（版本选择下拉的数据源）。
 * 平台搜索把同曲跨专辑条目归并隐藏时（tx 的 grp / kg 的 Grp 归并，均由各平台 handleResult
 * 附加为 grpList）展开为独立候选——版本选择的意义正是让用户甄别自动评分难以取舍的专辑归属
 * （如《成人礼》vs《超人气女组合》）
 */
const searchMatchCandidates = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<MbzMatchChoiceItem[]> => {
  const query = `${candidate.title} ${candidate.artists[0] || ''}`.trim()
  const result = await music[source].musicSearch.search(query, 1, candidateSearchLimit[source] ?? pageLimit).catch(() => null)
  const list = ((result?.list ?? []) as any[]).flatMap(item => [item, ...((item.grpList ?? []) as any[])])
  return list
    .map((item: any) => ({ raw: item, score: scoreMatch(item, candidate) }))
    .filter((item: { raw: any, score: number }) => item.score >= 0)
    .sort((a: { score: number }, b: { score: number }) => b.score - a.score)
    .map((item: { raw: any, score: number }) => ({
      musicInfo: markRaw(toNewMusicInfo(item.raw)),
      score: item.score,
    }))
    // 同 songmid 去重（搜索结果偶发重复行 / 主条目与变体同 id）：保序保留首个
    .filter((item, index, arr) => arr.findIndex(x => x.musicInfo.id == item.musicInfo.id) == index)
}

/** 加载版本候选并填充 matchChoiceState（序号守卫：被更新的加载取代时返回 null，不回填旧数据） */
const fillMatchChoices = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<MbzMatchChoiceItem[] | null> => {
  const seq = ++matchChoiceSeq
  matchChoiceState.items = []
  matchChoiceState.loading = true
  const items = await searchMatchCandidates(candidate, source)
  if (seq != matchChoiceSeq) return null
  matchChoiceState.items = items
  matchChoiceState.loading = false
  return items
}

/**
 * 下载/加歌单弹窗：加载版本候选填充 matchChoiceState（弹窗内下拉消费），不弹独立选择弹窗；
 * 返回 null 仅表示已被更新的加载取代（弹窗下拉以 matchChoiceState 实时数据为准）
 */
export const loadMatchChoices = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<MbzMatchChoiceItem[] | null> => {
  // 若有残留的播放选择弹窗待决，先取消（两者共用候选数据，后开的操作胜出）
  matchChoiceState.resolve?.(null)
  matchChoiceState.resolve = null
  matchChoiceState.visible = false
  return fillMatchChoices(candidate, source)
}

/**
 * 打开播放版本选择弹窗：候选加载完成后才显示（与艺术家选择弹窗一致——出现即完整内容，
 * 避免加载态→内容态的宽度跳变），UI 端 resolveMatchChoice 结算；
 * 返回选中的平台曲目（写入匹配缓存供批量操作复用），null=用户关闭弹窗（放弃本次操作，上游静默中止；
 * 无候选时弹窗内以空态选项展示原因，同样由用户关闭后静默返回 null）
 */
export const openMatchChoice = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<LX.Music.MusicInfo | null> => {
  // 结算可能残留的上一弹窗（快速连续操作时 resolve 会被覆盖，先取消避免悬挂）
  matchChoiceState.resolve?.(null)
  matchChoiceState.resolve = null
  const items = await fillMatchChoices(candidate, source)
  // 被更新的加载（快速操作其他曲目）或下载/加歌单操作取代：按取消处理，弹窗不显示
  if (!items) return null
  matchChoiceState.visible = true
  return await new Promise<LX.Music.MusicInfo | null>(resolve => {
    matchChoiceState.resolve = choice => {
      if (choice) setMatchCache(`${source}__${candidate.key}`, choice.musicInfo)
      resolve(choice ? choice.musicInfo : null)
    }
  })
}

/** 结算播放版本选择：item=选中候选，null=取消（×/背景点击/中止） */
export const resolveMatchChoice = (choice: MbzMatchChoiceItem | null) => {
  if (!matchChoiceState.visible) return
  matchChoiceState.visible = false
  const resolve = matchChoiceState.resolve
  matchChoiceState.resolve = null
  matchChoiceState.items = []
  resolve?.(choice)
}

/** 关闭播放版本选择弹窗（取消）：新搜索/清空搜索框/中止时调用，避免旧 promise 悬挂与弹窗残留 */
export const closeMatchChoice = () => {
  resolveMatchChoice(null)
}

/**
 * 播放时的即时平台匹配（结果缓存，重复点击不重复请求）
 */
export const matchOnPlay = async(candidate: MbzCandidate, source: LX.OnlineSource): Promise<LX.Music.MusicInfo | null> => {
  const key = `${source}__${candidate.key}`
  const cached = matchCache.get(key)
  if (cached) return cached
  const pending = pendingMatch.get(key)
  if (pending) return pending
  const task = (async() => {
    const match = await matchCandidate(candidate, source)
    if (match) setMatchCache(key, match)
    return match
  })()
  pendingMatch.set(key, task)
  try {
    return await task
  } finally {
    pendingMatch.delete(key)
  }
}

/**
 * 将 MusicBrainz 候选项转换为占位曲目信息（原始数据，播放前会替换为平台匹配结果）
 */
const toMbzMusicInfo = (candidate: MbzCandidate, source: LX.OnlineSource): LX.Music.MusicInfo => {
  const info = {
    id: `mbz__${candidate.key}`,
    name: candidate.title,
    singer: candidate.artists.join(' / '),
    source,
    interval: candidate.duration ? formatPlayTime(candidate.duration / 1000) : '',
    meta: {
      songId: '',
      albumName: candidate.album,
      qualitys: [],
      _qualitys: {},
      mbzGroupId: candidate.mbzGroupId,
      mbzType: candidate.primaryType,
      mbzTrackMbid: candidate.mbid,
      mbzArtistMbid: candidate.artistMbid,
      mbzReleaseMbid: candidate.releaseMbid,
      mbzReleaseCatalog: candidate.releaseCatalog,
      mbzReleaseBarcode: candidate.releaseBarcode,
      mbzMediaFormat: candidate.mediaFormat,
    },
  }
  return markRaw(info) as LX.Music.MusicInfo
}

/**
 * 将作品集（组）转换为组行占位信息（meta.mbzGroup 内嵌版本下拉数据，供展开/选版使用）
 */
const toMbzGroupMusicInfo = (group: MbzGroupFull, source: LX.OnlineSource): LX.Music.MusicInfo => {
  const info = {
    id: `mbz_group__${group.id}`,
    name: group.title,
    singer: group.artists.join(' / '),
    source,
    interval: '',
    meta: {
      songId: '',
      albumName: group.title,
      qualitys: [],
      _qualitys: {},
      mbzGroupId: group.id,
      mbzType: group.primaryType,
      mbzArtistMbid: group.primaryArtistMbid,
      mbzGroup: {
        id: group.id,
        title: group.title,
        artists: group.artists,
        primaryType: group.primaryType,
        date: group.date,
        releases: group.releaseOptions,
      },
    },
  }
  // 组行 meta 不满足 MusicInfoOnline 的完整契约（无平台必填的 qualitys/_qualitys，
  // 组行模板不渲染音质徽章），需双断言绕过类型检查；接入方勿读组行占位的平台字段
  return markRaw(info) as unknown as LX.Music.MusicInfo
}

/**
 * 生成作品集指定版本的曲目行（占位 MusicInfo；版本切换后重新生成，行 id 含版本 id）
 */
export const buildGroupTracks = (groupId: string, releaseId: string): LX.Music.MusicInfo[] => {
  if (lastResultKey !== listInfo.key) return []
  const group = lastResult?.groups.find(item => item.id == groupId)
  if (!group) return []
  return groupTracks(group, releaseId).map(candidate => toMbzMusicInfo(candidate, lastSource))
}

/**
 * 从占位曲目 id（mbz__<groupId>__<releaseId>__<mediaIdx>__<recId>）反查候选（播放匹配用；
 * 组行 id 以 mbz_group__ 开头，不匹配返回 null）
 */
export const findCandidate = (id: string): MbzCandidate | null => {
  if (!id.startsWith('mbz__')) return null
  // 旧搜索结果（清空/新搜索后 lastResult 未同步）不参与解析，避免对过期展示行返回过期候选
  if (lastResultKey !== listInfo.key) return null
  const fullKey = id.slice(5)
  const parts = fullKey.split('__')
  if (parts.length < 4) return null
  const groupId = parts[0]
  const releaseId = parts[1]
  const group = lastResult?.groups.find(item => item.id == groupId)
  if (!group) return null
  // 按 key 精确匹配（含媒体序号）：同 release 多媒体引用同一 recording 时（CD+DVD 合版），
  // 点击 DVD 行不会解析到 CD 行候选，mediaFormat 等悬浮元数据与所击行一致
  return groupTracks(group, releaseId).find(track => track.key == fullKey) ?? null
}

/**
 * 按关键词查艺术家候选数组（正缓存 + 负缓存 + in-flight 并发去重，缓存上限淘汰最旧）
 * @returns 候选数组（含 rank，已按 rank→score 排序，供重名判定与选择器使用）；null=查无此艺人（负缓存）
 * @param signal 可选中断信号：中止时在请求边界静默抛 AbortError（不写缓存），
 * 由调用方（action.search）统一处理；已被接受的中断请求本身会继续跑完
 */
const getArtistCandidates = async(text: string, signal?: AbortSignal): Promise<MbzArtist[] | null> => {
  if (signal?.aborted) throw abortError()
  const cached = artistCandidatesCache.get(text)
  if (cached && Date.now() - cached.at < ARTIST_CACHE_TTL_MS) {
    if (signal?.aborted) throw abortError()
    return cached.candidates
  }
  const negAt = artistNegativeCache.get(text)
  if (negAt && Date.now() - negAt < ARTIST_NEGATIVE_TTL_MS) return null
  const pending = pendingArtist.get(text)
  if (pending) {
    return pending.then(result => {
      if (signal?.aborted) throw abortError()
      return result
    })
  }
  const task = (async() => {
    const artists = await findArtistCandidates(text)
    if (artists.length) {
      // 先 delete 再 set（真 LRU）：TTL 过期后重设现有 key 不更新插入顺序，会被当作「最早插入」淘汰
      artistCandidatesCache.delete(text)
      artistCandidatesCache.set(text, { candidates: artists, at: Date.now() })
      if (artistCandidatesCache.size > ARTIST_CACHE_MAX) {
        const oldest = artistCandidatesCache.keys().next().value
        if (oldest) artistCandidatesCache.delete(oldest)
      }
      artistNegativeCache.delete(text)
    } else {
      artistNegativeCache.delete(text)
      artistNegativeCache.set(text, Date.now())
      if (artistNegativeCache.size > ARTIST_CACHE_MAX) {
        const oldest = artistNegativeCache.keys().next().value
        if (oldest) artistNegativeCache.delete(oldest)
      }
    }
    return artists.length ? artists : null
  })()
  pendingArtist.set(text, task)
  try {
    const result = await task
    if (signal?.aborted) throw abortError()
    return result
  } finally {
    pendingArtist.delete(text)
  }
}

export const search = async(text: string, source: LX.OnlineSource, page: number): Promise<LX.Music.MusicInfo[]> => {
  if (!text) {
    // 清空搜索框（v-show 隐藏，组件不卸载）：中止进行中的拉取 + 后台自动补拉循环 + 补武装刷新，
    // 并关闭可能打开的艺术家选择弹窗；同时清空已选艺术家记忆——用户清空后重搜同词应重新弹选择器，而非沿用旧选择
    closeArtistChoice()
    closeMatchChoice()
    currentSearchController?.abort()
    ensureRefillController?.abort()
    cancelAllRefills()
    chosenArtistCache.clear()
    reset()
    lastResult = null
    lastResultKey = null
    return []
  }
  // 新搜索替换前一个：中止旧拉取、关闭仍打开的艺术家选择弹窗（其进行中请求停止，结果丢弃、不入缓存）
  closeArtistChoice()
  closeMatchChoice()
  currentSearchController?.abort()
  const searchController = new AbortController()
  currentSearchController = searchController
  const key = `${page}__${source}__${text}`
  searchState.searchKey = key
  searchState.isSearching = true
  searchState.groupTotal = null
  searchState.artistMbid = null
  searchState.partialFailed = false
  searchState.progress.done = 0
  searchState.progress.total = 0
  listInfo.noItemLabel = window.i18n.t('list__loading')

  let artist: MbzArtist | null = null
  let loadFailed = false
  try {
    const candidates = await getArtistCandidates(text, searchController.signal)
    if (candidates?.length) {
      // 重名判定：名称或别名与搜索词「全等」的候选（rank>=2）多于 1 个 → 弹选择器让用户选择；
      // 否则自动取排序首位（含 rank 全为 0 的模糊匹配，维持现自动行为避免骚扰）
      const strong = candidates.filter(item => item.rank >= 2)
      if (strong.length > 1) {
        const rememberedId = chosenArtistCache.get(text)
        if (rememberedId) {
          artist = candidates.find(item => item.id == rememberedId) ?? strong[0]
        } else {
          artist = await openArtistChoice(strong)
          if (searchController.signal.aborted) throw abortError()
          if (!artist) {
            // 用户取消选择（关闭弹窗）：恢复搜索未开始的「搜我所想~~」提示页——
            // 清空搜索词，由 search('')/reset 现有重置链路复位（提示页仅 searchText 为空时显示）
            searchState.isSearching = false
            listInfo.noItemLabel = ''
            setSearchText('')
            return []
          }
          chosenArtistCache.set(text, artist.id)
          if (chosenArtistCache.size > ARTIST_CACHE_MAX) {
            const oldest = chosenArtistCache.keys().next().value
            if (oldest) chosenArtistCache.delete(oldest)
          }
        }
      } else {
        artist = strong[0] ?? candidates[0]
      }
    }
  } catch (error) {
    if ((error as Error)?.name == 'AbortError') {
      // 搜索已中止（切换页面/取消勾选/新搜索/清空搜索框）：静默退出，不更新 UI、不写缓存。
      // 仅当无更新的搜索接手（孤立中止，即组件卸载/取消勾选）时复位整个搜索状态，
      // 避免残留「看似终止但列表空白/过期进度」的半成品状态；被新搜索替换时由新搜索负责管理
      if (currentSearchController === searchController) {
        reset()
        lastResult = null
        lastResultKey = null
      }
      return []
    }
    isDebug && console.log(error)
    loadFailed = true
  }
  if (searchState.searchKey != key) {
    // 本搜索已过期（searchKey 已变化，说明存在更新的搜索或 reset）：isSearching 由更新的搜索（或 reset）负责复位，此处不干预
    return []
  }
  if (!artist) {
    listInfo.list = []
    listInfo.key = null
    listInfo.noItemLabel = window.i18n.t(loadFailed ? 'search__mbz_load_failed' : 'search__mbz_no_artist')
    searchState.isSearching = false
    return []
  }
  let result: MbzRangeResult | null = null
  try {
    result = await getArtistDiscography(artist.id, (done, total) => {
      if (searchState.searchKey != key) return
      searchState.progress.done = done
      searchState.progress.total = total
    }, searchController.signal)
  } catch (error) {
    if ((error as Error)?.name == 'AbortError') {
      // 搜索已中止（切换页面/取消勾选/新搜索/清空搜索框）：静默退出，不更新 UI、不写缓存。
      // 仅当无更新的搜索接手（孤立中止，即组件卸载/取消勾选）时复位整个搜索状态，
      // 避免残留「看似终止但列表空白/过期进度」的半成品状态；被新搜索替换时由新搜索负责管理
      if (currentSearchController === searchController) {
        reset()
        lastResult = null
        lastResultKey = null
      }
      return []
    }
    isDebug && console.log(error)
  }
  if (searchState.searchKey != key) {
    // 本搜索已过期（searchKey 已变化，说明存在更新的搜索或 reset）：isSearching 由更新的搜索（或 reset）负责复位，此处不干预
    return []
  }
  if (!result) {
    listInfo.list = []
    listInfo.key = null
    listInfo.noItemLabel = window.i18n.t('search__mbz_load_failed')
    searchState.isSearching = false
    return []
  }
  lastResult = result
  lastResultKey = key
  lastSource = source
  searchState.groupTotal = result.groupTotal
  searchState.artistMbid = artist.id
  // 全量作品集行（不分页）：版本与曲目由用户在界面上展开/选择；组数唯一真源为 searchState.groupTotal
  const list = result.groups.map(group => toMbzGroupMusicInfo(group, source))
  listInfo.list = list
  listInfo.key = key
  listInfo.noItemLabel = list.length
    ? ''
    : window.i18n.t(result.failedPages > 0 || result.failedOrphans > 0 ? 'search__mbz_load_failed' : 'search__mbz_no_result')
  searchState.isSearching = false
  if (list.length) void addHistoryWord(text)
  // 部分失败：有部分数据时照常展示并标记叹号（等待后台补拉完成自动刷新）；
  // 无任何数据时 noItemLabel 已给出失败文案，不再叠加叹号，避免「无记录」与「部分失败」语义矛盾
  if ((result.failedPages > 0 || result.failedOrphans > 0) && list.length > 0) {
    searchState.partialFailed = true
    void result.refilled.then(async() => {
      // 中止后（组件卸载/取消勾选/新搜索接手）不再刷新 store：补拉独立于 signal 运行，
      // 其完成回调须显式判当前控制器与 signal 状态，避免在已卸载视图背后改写模块级状态
      if (searchController.signal.aborted) return
      if (currentSearchController !== searchController) return
      if (searchState.searchKey != key) return
      const fresh = await getArtistDiscography(artist.id, undefined, searchController.signal).catch(() => null)
      if (searchController.signal.aborted) return
      if (currentSearchController !== searchController || !fresh || searchState.searchKey != key) return
      searchState.partialFailed = fresh.failedPages > 0 || fresh.failedOrphans > 0
      lastResult = fresh
      searchState.groupTotal = fresh.groupTotal
      const freshList = fresh.groups.map(group => toMbzGroupMusicInfo(group, source))
      listInfo.list = freshList
    })
  }
  return list
}
