import { LIST_IDS } from '@common/constants'
import { ref } from '@common/utils/vueTools'
import { playList } from '@renderer/core/player/action'
import { getListMusics, addListMusics } from '@renderer/store/list/action'
import { assertApiSupport } from '@renderer/store/utils'
import { search as searchMbz, matchOnPlay, openMatchChoice, loadMatchChoices, findCandidate } from '@renderer/store/search/mbz'

export default () => {
  const listRef = ref<any>(null)

  const search = (text: string, sourceId: LX.OnlineSource, page: number) => {
    void searchMbz(text, sourceId, page).then((list: LX.Music.MusicInfo[]) => {
      if (list.length) {
        setTimeout(() => {
          if (listRef.value) listRef.value.scrollToTop()
        })
      }
    })
  }

  /**
   * 占位项（MusicBrainz 候选）即时匹配为平台曲目；非占位项原样返回
   * 曲目行 id 为 mbz__<groupId>__<releaseId>__<mediaIdx>__<recId>，按 id 反查候选（不依赖列表下标，
   * 列表为「组行 + 展开曲目行」动态合成，下标不可信）
   * 仅供批量链路（resolveList）静默解析；单曲播放走 resolvePlaceholderInteractive 弹窗选择
   */
  const resolvePlaceholder = async(musicInfo: LX.Music.MusicInfo | undefined): Promise<LX.Music.MusicInfo | null> => {
    if (typeof musicInfo?.id != 'string' || !musicInfo.id.startsWith('mbz__')) {
      // 组行占位（mbz_group__ 前缀）不可解析为平台曲目：Ctrl+A/Shift 范围选择会包含组行，
      // 返回 null 交给批量链路静默跳过，避免 songId 为空的占位数据流入歌单/下载/播放
      return typeof musicInfo?.id == 'string' && musicInfo.id.startsWith('mbz_group__') ? null : musicInfo ?? null
    }
    const candidate = findCandidate(musicInfo.id)
    if (!candidate) return null
    return matchOnPlay(candidate, musicInfo.source as LX.OnlineSource)
  }

  /**
   * 单曲操作（播放/稍后播放）的交互式解析：弹出版本选择弹窗（与艺人选择弹窗同款交互），
   * 选定后返回所选平台曲目；非占位项原样返回，组行/反查失败返回 null（上游按未匹配提示）
   */
  const resolvePlaceholderInteractive = async(musicInfo: LX.Music.MusicInfo | undefined): Promise<LX.Music.MusicInfo | null> => {
    if (typeof musicInfo?.id != 'string' || !musicInfo.id.startsWith('mbz__')) {
      return typeof musicInfo?.id == 'string' && musicInfo.id.startsWith('mbz_group__') ? null : musicInfo ?? null
    }
    const candidate = findCandidate(musicInfo.id)
    if (!candidate) return null
    return openMatchChoice(candidate, musicInfo.source as LX.OnlineSource)
  }

  /**
   * 下载/加歌单单曲操作：加载版本候选，完成后才返回（弹窗随后打开，出现即完整内容，
   * 避免加载态→内容态的宽度跳变）；返回 false=非曲目占位/反查失败/被更新的操作取代（不开弹窗），
   * true=候选就绪（空候选也返回 true，由弹窗内空态选项展示原因）
   */
  const loadMbzChoices = async(musicInfo: LX.Music.MusicInfo | undefined): Promise<boolean> => {
    if (typeof musicInfo?.id != 'string' || !musicInfo.id.startsWith('mbz__')) return false
    const candidate = findCandidate(musicInfo.id)
    if (!candidate) return false
    const items = await loadMatchChoices(candidate, musicInfo.source as LX.OnlineSource)
    return items != null
  }

  const playSong = (song: LX.Music.MusicInfo) => {
    if (!assertApiSupport(song.source)) return

    void getListMusics(LIST_IDS.DEFAULT).then(async defaultListMusics => {
      await addListMusics(LIST_IDS.DEFAULT, [song])

      const targetIndex = defaultListMusics.findIndex(s => s.id === song.id)
      if (targetIndex > -1) playList(LIST_IDS.DEFAULT, targetIndex)
    })
  }

  const handlePlayList = async(index: number, list: LX.Music.MusicInfo[]) => {
    // 越界防御：列表为「组行 + 展开曲目行」动态合成，重建期间发出的索引可能落在新列表范围外
    if (!list || index < 0 || index >= list.length) return
    const targetSong = await resolvePlaceholderInteractive(list[index])
    // null = 用户关闭版本选择弹窗放弃本次操作（无候选时弹窗内已展示空态），静默中止
    if (!targetSong) return
    playSong(targetSong)
  }

  return {
    listRef,
    search,
    resolvePlaceholder,
    resolvePlaceholderInteractive,
    loadMbzChoices,
    handlePlayList,
  }
}
