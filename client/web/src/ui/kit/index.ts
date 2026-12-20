// AIOA Kit (#214): Web 端的品牌组件, 名字与安卓 kit 包同名, 目录在 protocol/src/v1/ui-kit.ts (tools/check-kit.ts 核对两端齐全)。
// 页面与插件界面渲染器都从这里引; 原子控件 (Button, Input, Badge...) 仍直接用 HX-UI。
export { KitBackdrop, KitBrandMark } from "./brand";
export { KitPage } from "./page";
export { KitBlock, KitChevron, KitFold, KitSection, KitTabs, type KitTab } from "./block";
export { KitFacts, KitLink, KitMedia, KitNotice, KitStat, KitStats, KitSteps, KitTable, KitText, type KitCell } from "./data";
export { KitError, KitLoading, KitQuiet } from "./states";
export { KitRow, KitRowGroup, KitTree, type KitBadge, type KitTreeGroup } from "./rows";
export { KitActions, KitForm } from "./actions";
export { KitAgentCard, KitAgentCards, KitAttention, KitChipList, KitDigest, KitGroup, KitOrbit, KitRail, KIT_PEEK, type KitAttnRow, type KitLine, type KitRailItem } from "./agent";
export { KitEntityHead, KIT_ENTITY_FACE, type KitEntitySize } from "./entity";
export { KitConfirm, type KitConfirmProps } from "./confirm";
export { KitOverlay, type KitOverlayAction, type KitOverlayKind, type KitOverlayProps, type KitOverlaySize } from "./overlay";
export { AnimeFace, FaceGlyph, KitAvatar, KitAvatarStack, KIT_AVATAR_PX, MASCOTS, lookFace, mascotIndex, mascotOf, useFaceSrc, type Face, type KitAvatarSize } from "./avatar";
export { KitAvatarEdit } from "./avatar-edit";
export { KitImagePicker, useKitImagePicker, type KitCrop, type KitImagePickerApi, type KitPicked, type KitPickOptions } from "./image-picker";
export { KitImageViewer, type KitImage, type KitViewerAction } from "./image-viewer";
export { KitAlbum, KIT_ALBUM_MAX, kitAlbumCols, type KitAlbumTile } from "./album";
export { KitChips, KitSegment, type KitChoice } from "./picker";
export { filterPeople, KitPeoplePicker, type PeopleScope, type Person, type RoleOption } from "./people-picker";
export { KitSpark, KIT_SPARK_BAND, type KitSparkRef } from "./spark";
export { KitCombo, KitComboLegend, niceRange, niceTicks, type KitComboDot, type KitComboRef, type KitComboSeries } from "./chart";
export { KIT_BADGE, KIT_DOT, KIT_TEXT, SERIES, seriesOf, tint, TONE, type KitTone, type Tone } from "./tone";
export { KitMenu, KitMenuItems, useKitMenu, copyText, fullLink, type KitMenuItem } from "./KitMenu";
export { KitInlineEdit, KitNameDialog } from "./inline-edit";
export { KitCopy, kitCopy, kitShare, kitToast, KitToaster, type KitToastOptions } from "./feedback";
export { KitGlow, type KitGlowLook, type KitGlowTrigger } from "./glow";
export { inlineCommit, NAME_MAX } from "./inline-edit-model";
export { AgentIcon, GithubIcon, TopicDoneIcon, TopicIcon, TopicNewIcon, TopicPutIcon } from "./agent-icon";
