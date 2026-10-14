import { ref, nextTick } from '@common/utils/vueTools'
import useResolvePlaceholder from './useResolvePlaceholder'

export default ({ selectedList, props }) => {
  const isShowListAdd = ref(false)
  const isShowListAddMultiple = ref(false)
  const selectedAddMusicInfo = ref(null)
  const addMultipleList = ref([])
  const { resolveTarget, resolveList } = useResolvePlaceholder({ props })

  const handleShowMusicAddModal = async(index, single) => {
    if (selectedList.value.length && !single) {
      const list = await resolveList(selectedList.value)
      if (!list) return
      addMultipleList.value = list
      isShowListAddMultiple.value = true
    } else {
      const info = props.list[index]
      // mbz 占位曲目：打开加歌单弹窗前先由视图加载版本候选（加载完成弹窗才显示，内容即完整），
      // 不做前置静默匹配——版本由用户在弹窗内选定
      if (props.loadMbzChoices && typeof info?.id == 'string' && info.id.startsWith('mbz__')) {
        // 返回 false = 候选反查失败（列表重建瞬间的过期行）或被更新的操作取代：
        // 静默放弃本次操作（与版本选择弹窗取消静默语义一致），不弹提示
        if (!await props.loadMbzChoices(info)) return
        selectedAddMusicInfo.value = info
        nextTick(() => {
          isShowListAdd.value = true
        })
        return
      }
      const targetSong = await resolveTarget(props.list[index])
      if (!targetSong) return
      selectedAddMusicInfo.value = targetSong
      nextTick(() => {
        isShowListAdd.value = true
      })
    }
  }

  return {
    isShowListAdd,
    isShowListAddMultiple,
    addMultipleList,
    selectedAddMusicInfo,
    handleShowMusicAddModal,
  }
}
