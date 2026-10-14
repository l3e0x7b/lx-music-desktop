import { reactive } from '@common/utils/vueTools'
import type { MbzArtist } from '@renderer/utils/musicBrainz'

/** mbz 已不分页：组数唯一真源为 searchState.groupTotal，此处仅存展示列表与状态标识 */
export declare interface MbzListInfo {
  list: LX.Music.MusicInfo[]
  key: string | null
  noItemLabel: string
}

export declare interface SearchProgress {
  done: number
  total: number
}

export declare interface MbzSearchState {
  isSearching: boolean
  searchKey: string
  /** 作品集总数（null=未完成搜索，不展示） */
  groupTotal: number | null
  /** 当前搜索艺术家的 MBID（搜索成功时写入，供 summary 超链接到官网主页；空结果/未完成搜索为 null） */
  artistMbid: string | null
  /** 部分拉取失败：已展示部分数据，后台正在补拉（summary 后显示叹号标识） */
  partialFailed: boolean
  progress: SearchProgress
}

export const listInfo: MbzListInfo = reactive({
  list: [],
  key: null,
  noItemLabel: '',
})

export const searchState: MbzSearchState = reactive({
  isSearching: false,
  searchKey: '',
  groupTotal: null,
  artistMbid: null,
  partialFailed: false,
  progress: {
    done: 0,
    total: 0,
  },
})

export declare interface MbzArtistChoiceState {
  /** 是否显示艺术家选择下拉（重名候选） */
  visible: boolean
  /** 重名候选（rank>=2，已按 rank→score 排序，名称全等者排前） */
  candidates: MbzArtist[]
  /** 等待 UI 端回调（resolveArtistChoice）；null=当前无待选 */
  resolve: ((artist: MbzArtist | null) => void) | null
}

/** 艺术家选择下拉状态：重名时由 action.openArtistChoice 写入、UI 端 resolveArtistChoice 结算 */
export const artistChoiceState: MbzArtistChoiceState = reactive({
  visible: false,
  candidates: [],
  resolve: null,
})

/** 版本选择候选条目（平台搜索结果，按匹配评分降序展示） */
export declare interface MbzMatchChoiceItem {
  /** 平台曲目信息（选定后直接用于播放/下载/加歌单） */
  musicInfo: LX.Music.MusicInfo
  /** 匹配评分（scoreMatch 结果，负分候选不参与展示） */
  score: number
}

export declare interface MbzMatchChoiceState {
  /** 是否显示播放版本选择弹窗（下载/加歌单弹窗复用 items 数据，不消费本字段） */
  visible: boolean
  /** 是否正在从平台搜索候选 */
  loading: boolean
  /** 候选列表（已按评分降序；空数组 + !loading = 平台无候选） */
  items: MbzMatchChoiceItem[]
  /** 等待 UI 端回调（resolveMatchChoice）；null=取消/无候选 */
  resolve: ((choice: MbzMatchChoiceItem | null) => void) | null
}

/** 版本选择状态：播放弹窗（openMatchChoice 写入）与下载/加歌单弹窗（loadMatchChoices 写入 items）共用候选数据 */
export const matchChoiceState: MbzMatchChoiceState = reactive({
  visible: false,
  loading: false,
  items: [],
  resolve: null,
})

export const reset = () => {
  listInfo.list = []
  listInfo.key = null
  listInfo.noItemLabel = ''
  searchState.isSearching = false
  searchState.searchKey = ''
  searchState.groupTotal = null
  searchState.artistMbid = null
  searchState.partialFailed = false
  searchState.progress.done = 0
  searchState.progress.total = 0
}
