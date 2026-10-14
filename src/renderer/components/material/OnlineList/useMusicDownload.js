import { ref, nextTick } from '@common/utils/vueTools'
import useResolvePlaceholder from './useResolvePlaceholder'

export default ({ selectedList, props }) => {
  const isShowDownload = ref(false)
  const isShowDownloadMultiple = ref(false)
  const musicInfo = ref(null)
  const downloadMultipleList = ref([])
  const { resolveTarget, resolveList } = useResolvePlaceholder({ props })

  const handleShowDownloadModal = async(index, single) => {
    if (selectedList.value.length && !single) {
      const list = await resolveList(selectedList.value)
      if (!list) return
      downloadMultipleList.value = list
      isShowDownloadMultiple.value = true
    } else {
      const info = props.list[index]
      // mbz 占位曲目：打开下载弹窗前先由视图加载版本候选（加载完成弹窗才显示，内容即完整），
      // 不做前置静默匹配——版本由用户在弹窗内选定
      if (props.loadMbzChoices && typeof info?.id == 'string' && info.id.startsWith('mbz__')) {
        // 返回 false = 候选反查失败（列表重建瞬间的过期行）或被更新的操作取代：
        // 静默放弃本次操作（与版本选择弹窗取消静默语义一致），不弹提示
        if (!await props.loadMbzChoices(info)) return
        musicInfo.value = info
        nextTick(() => {
          isShowDownload.value = true
        })
        return
      }
      const targetSong = await resolveTarget(props.list[index])
      if (!targetSong) return
      musicInfo.value = targetSong
      nextTick(() => {
        isShowDownload.value = true
      })
    }
  }

  return {
    isShowDownload,
    isShowDownloadMultiple,
    downloadMultipleList,
    selectedDownloadMusicInfo: musicInfo,
    handleShowDownloadModal,
  }
}
