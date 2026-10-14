<template>
  <div :class="$style.container">
    <div v-show="searchState.isSearching" :class="$style.progress">
      <div :class="$style.progressBar">
        <div :class="$style.progressInner" :style="{ width: `${progressWidth}%` }"></div>
      </div>
      <span :class="$style.progressText">{{ progressText }}</span>
    </div>
    <div :class="$style.list">
      <material-online-list
        ref="listRef"
        :page="1"
        :limit="30"
        :total="searchState.groupTotal ?? 0"
        :list="displayList"
        :no-item="listInfo.noItemLabel"
        :resolve-placeholder="resolvePlaceholder"
        :resolve-placeholder-interactive="resolvePlaceholderInteractive"
        :load-mbz-choices="loadMbzChoices"
        :mbz-choices="matchChoiceState"
        :mbz="true"
        :mbz-expanded="expandedList"
        check-api-source
        @mbz-toggle-expand="handleMbzToggleExpand"
        @mbz-select-release="handleMbzSelectRelease"
        @play-list="handlePlayList"
      />
    </div>
    <!-- 播放版本选择弹窗：与艺术家选择弹窗同款交互与尺寸（候选加载完成后才显示，出现即完整内容；
         下拉 change 即结算；关闭=放弃本次操作） -->
    <material-modal :show="matchChoiceState.visible" :bg-close="true" @close="handleMatchChoiceCancel">
      <main :class="$style.matchChoice">
        <select v-model="selectedMatchId" :class="$style.matchChoiceSelect" @change="handleMatchChoiceSelect">
          <option value="" disabled>{{ $t('search__mbz_match_choose_placeholder') }}</option>
          <option v-if="!matchChoiceState.items.length" value="" disabled>{{ $t('search__mbz_match_empty') }}</option>
          <option v-for="item in matchChoiceState.items" :key="item.musicInfo.id" :value="item.musicInfo.id">{{ formatMusicOptionText(item.musicInfo) }}</option>
        </select>
      </main>
    </material-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from '@common/utils/vueTools'
import { searchText } from '@renderer/store/search/state'
import { listInfo, searchState, buildGroupTracks, ensureRefill, resolveMatchChoice, matchChoiceState } from '@renderer/store/search/mbz'
import { formatMusicOptionText } from '@renderer/utils'
import useList from './useList'

interface Props {
  sourceId: LX.OnlineSource
  page: number
}

const props = defineProps<Props>()

const {
  listRef,
  search,
  resolvePlaceholder,
  resolvePlaceholderInteractive,
  loadMbzChoices,
  handlePlayList: handlePlayListBase,
} = useList()

// 展开的作品集（可同时展开多个）；选中版本存于组行 meta.mbzReleaseId（默认官网序第一行）
const expanded = reactive(new Set<string>())

/** 曲目行追加组内序号（从 1 计数），供列表组件序号列展示 */
const appendTracks = (rows: LX.Music.MusicInfo[], groupId: string, releaseId: string) => {
  const tracks = buildGroupTracks(groupId, releaseId)
  for (let i = 0; i < tracks.length; i++) {
    tracks[i].meta.mbzTrackIndex = i + 1
    rows.push(tracks[i])
  }
}

/** 展示列表 = 组行 + 已展开组的曲目行（版本切换时自动重建，行 id 含版本 id）；
 * 所有作品集（含单曲组）统一为组行：展开后展示所选版本曲目行；
 * 孤儿组（release browse 无关联 release，如 Various Artists 合辑）releases 为空：组行照常展示。
 * 列表为显式重建（rebuildList）：切换版本/展开状态时强制重建，不依赖 computed 依赖追踪；
 * 选中版本直接读写组行 meta（markRaw 普通对象），不依赖任何响应式容器 */
const displayList = ref<LX.Music.MusicInfo[]>([])
const rebuildList = () => {
  const rows: LX.Music.MusicInfo[] = []
  for (let gi = 0; gi < listInfo.list.length; gi++) {
    const groupRow = listInfo.list[gi]
    const groupMeta = groupRow.meta?.mbzGroup
    if (!groupMeta) continue
    groupRow.meta.mbzGroupIndex = gi + 1
    rows.push(groupRow)
    const releaseId = groupRow.meta.mbzReleaseId ?? groupMeta.releases[0]?.id
    if (!releaseId) continue
    if (!expanded.has(groupMeta.id)) continue
    appendTracks(rows, groupMeta.id, releaseId)
  }
  displayList.value = rows
}
const expandedList = computed(() => [...expanded])

const handleMbzToggleExpand = (groupId: string) => {
  if (expanded.has(groupId)) expanded.delete(groupId)
  else expanded.add(groupId)
  rebuildList()
}
const handleMbzSelectRelease = ({ groupId, releaseId }: { groupId: string, releaseId: string }) => {
  const groupRow = listInfo.list.find(item => item.meta?.mbzGroup?.id == groupId)
  if (!groupRow) return
  groupRow.meta.mbzReleaseId = releaseId
  rebuildList()
}
const handlePlayList = (index: number) => {
  void handlePlayListBase(index, displayList.value)
}

// 播放版本选择弹窗（选项文本统一走 formatMusicOptionText：歌名 · 艺术家 · 专辑名 · 时长）
const selectedMatchId = ref('')
// 弹窗打开时下拉回到占位项（未选择状态）
watch(() => matchChoiceState.visible, (visible) => {
  if (visible) selectedMatchId.value = ''
})
/** 下拉 change 即结算：以当前选中项确定版本（与艺术家选择弹窗交互一致） */
const handleMatchChoiceSelect = () => {
  const item = matchChoiceState.items.find(item => item.musicInfo.id == selectedMatchId.value)
  if (item) resolveMatchChoice(item)
}
/** 关闭（右上角 × / 背景点击）：视为取消，放弃本次操作 */
const handleMatchChoiceCancel = () => {
  resolveMatchChoice(null)
}

// 切换页面（组件卸载）不再中断进行中的 mbz 拉取（与原生一致，后台跑完并缓存、返回秒回）；
// mbz 模式结束（取消勾选/切源到全部/切类型）的中止由 Search/index.vue 的 verifyQueryParams 触发 abortSearch
let searchTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => {
  clearTimeout(searchTimer)
})

// 新搜索开始时清空展开/选版状态（listInfo.key 每次搜索都会更新；组行 meta.mbzReleaseId 随列表重建自然重置）
watch(() => listInfo.key, () => {
  expanded.clear()
  rebuildList()
})

// 搜索完成/清空列表时重建展示列表（组行 meta 为 markRaw，深度监听 list 自身变化即可）；
// immediate：重挂载（如返回搜索页）时按内存保留的 listInfo.list 直接重建展示列表
watch(() => listInfo.list, rebuildList, { deep: true, immediate: true })

// 源/页/关键词任一变化触发搜索；合并为单一 watch 避免 text 与 source/page 同时变化时的重复 search
watch([() => props.sourceId, () => props.page, searchText], ([sourceId, page, text]) => {
  clearTimeout(searchTimer)
  // 切页后重挂载：已有结果（listInfo.key 命中）或仍在后台拉取（searchState.searchKey 命中且 isSearching）
  // 时都不重发——后台拉取继续完成并回填 store，返回秒回不重启搜索
  const key = `${page || 1}__${sourceId}__${text}`
  if (text && (listInfo.key === key || (searchState.searchKey === key && searchState.isSearching))) {
    // 上次结果不完整（partialFailed）时重新武装自动补拉循环（重读缓存零请求）：
    // 取消勾选会终止补拉循环，重进后需重新武装，使叹号语义与补拉行为恢复一致
    if (searchState.partialFailed) void ensureRefill()
    return
  }
  searchTimer = setTimeout(() => {
    search(text || '', sourceId, page || 1)
  })
}, { immediate: true })

const progressWidth = computed(() => {
  return searchState.progress.total ? Math.min(100, searchState.progress.done / searchState.progress.total * 100) : 0
})

const progressText = computed(() => {
  return window.i18n.t('search__mbz_loading', {
    done: searchState.progress.done,
  })
})
</script>


<style lang="less" module>
.container {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  display: flex;
  flex-flow: column nowrap;
}

.progress {
  flex: none;
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  gap: 10px;
  padding: 4px 15px 0;
  font-size: 12px;
  color: var(--color-font-label);
}

.progressBar {
  flex: auto;
  height: 4px;
  border-radius: 2px;
  background-color: var(--color-300);
  overflow: hidden;
}

.progressInner {
  height: 100%;
  border-radius: 2px;
  background-color: var(--color-primary);
  transition: width 0.3s ease;
}

.progressText {
  flex: none;
  white-space: nowrap;
}

.list {
  flex: auto;
  min-height: 0;
  position: relative;
}

.matchChoice {
  // 与艺术家选择弹窗（SearchInput.vue .artistChoice）同款尺寸与布局
  padding: 15px;
  max-width: 420px;
  min-width: 280px;
  display: flex;
  flex-flow: column nowrap;
}

.matchChoiceSelect {
  // 与艺术家选择弹窗下拉（.artistChoiceSelect）同款样式
  display: block;
  width: 100%;
  box-sizing: border-box;
  font-size: 13px;
  color: var(--color-font);
  background-color: transparent;
  border: 1px solid var(--color-300);
  border-radius: 4px;
  padding: 6px 8px;
  cursor: pointer;
  outline: none;
}
</style>
