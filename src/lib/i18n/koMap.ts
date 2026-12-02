const KO_BY_KEY: Record<string, string> = {
  // 로딩 단계
  "loading.stage.start": "불러오기 시작...",
  "loading.stage.pathData": "경로 데이터 분석 중...",
  "loading.stage.angleData": "각도 데이터 분석 중...",
  "loading.stage.relativeAngle": "상대 각도 계산 중...",
  "loading.stage.tilePosition": "타일 배치 계산 중...",
  "loading.stage.complete": "분석 완료",
  "loading.preparingLargeFile": "대용량 채보 준비 중...",
  "loading.parsingLevel": "채보 불러오는 중...",
  "loading.buildingDecorations": "배경 장식 생성 중...",
  "loading.synthesizingHitsounds": "타격음 합성 중...",
  "loading.buildingScene": "스테이지 구성 중...",

  // 알림
  "editor.notifications.loadSuccess": "채보를 불러왔습니다!",
  "editor.notifications.noFileToPlay": "먼저 채보(.adofai / .zip) 파일을 불러와 주세요.",

  // 판정
  "HitMargin.TooEarly": "너무 빠름!!",
  "HitMargin.VeryEarly": "빠름!",
  "HitMargin.EarlyPerfect": "조금 빠름!",
  "HitMargin.Perfect": "정확!",
  "HitMargin.LatePerfect": "조금 느림!",
  "HitMargin.VeryLate": "느림!",
  "HitMargin.TooLate": "너무 느림!!",
  "HitMargin.Multipress": "중복 입력",
  "HitMargin.FailMiss": "놓침",
  "HitMargin.FailOverload": "과입력",
  "HitMargin.Auto": "정확!",
  "HitMargin.OverPress": "미리 누름",
}

// 원본 중국어/영어 문구 → 자연스러운 한국어 자동 치환 사전
const KO_EXACT_TEXT: Record<string, string> = {
  // 공통 버튼/제목
  "设置": "설정",
  "Settings": "설정",
  "关闭": "닫기",
  "Close": "닫기",
  "取消": "취소",
  "Cancel": "취소",
  "确定": "확인",
  "确认": "확인",
  "Confirm": "확인",
  "OK": "확인",
  "保存": "저장",
  "Save": "저장",
  "重置": "초기화",
  "Reset": "초기화",
  "返回": "돌아가기",
  "Back": "돌아가기",
  "退出": "나가기",
  "Exit": "나가기",
  "导出": "내보내기",
  "Export": "내보내기",
  "导入": "불러오기",
  "Import": "불러오기",
  "打开": "열기",
  "Open": "열기",
  "播放": "재생",
  "Play": "재생",
  "暂停": "일시정지",
  "Pause": "일시정지",
  "停止": "정지",
  "Stop": "정지",
  "继续": "계속하기",
  "Resume": "계속하기",
  "重试": "다시 시도",
  "Retry": "다시 시도",
  "自动": "자동",
  "Auto": "자동",
  "开启": "켜기",
  "On": "켜기",
  "关闭 ": "끄기",
  "Off": "끄기",
  "无限制": "제한 없음",
  "Unlimited": "제한 없음",
  "原生": "원본 해상도",
  "Native": "원본 해상도",

  // 테마 & 언어
  "主题": "테마",
  "Theme": "테마",
  "浅色": "라이트 모드",
  "Light": "라이트 모드",
  "深色": "다크 모드",
  "Dark": "다크 모드",
  "跟随系统": "시스템 설정",
  "System": "시스템 설정",
  "语言": "언어",
  "Language": "언어",

  // 렌더링 & 성능
  "渲染器": "렌더러",
  "Renderer": "렌더러",
  "渲染方式": "렌더링 방식",
  "Render Method": "렌더링 방식",
  "同步": "동기",
  "Sync": "동기",
  "异步": "비동기",
  "Async": "비동기",
  "目标帧率": "목표 프레임 (FPS)",
  "Target Framerate": "목표 프레임 (FPS)",
  "渲染倍率": "렌더링 해상도 배율",
  "Render Scale": "렌더링 해상도 배율",
  "抗锯齿": "안티앨리어싱",
  "Antialias": "안티앨리어싱",
  "谱面载入方式": "채보 불러오기 방식",
  "Load Method": "채보 불러오기 방식",
  "输入方式": "입력 처리 방식",
  "Input Method": "입력 처리 방식",
  "拖尾": "행성 꼬리 효과",
  "Trail": "행성 꼬리 효과",
  "显示拖尾": "행성 꼬리 표시",
  "Show Trail": "행성 꼬리 표시",
  "性能监控": "프레임 통계 (Stats)",
  "Show Stats": "프레임 통계 (Stats)",
  "禁用轨道纹理": "타일 텍스처 끄기 (성능 향상)",
  "Disable Track Texture": "타일 텍스처 끄기 (성능 향상)",

  // 오디오 & 판정
  "打拍音": "타격음",
  "Hitsound": "타격음",
  "启用打拍音": "타격음 켜기",
  "Enable Hitsound": "타격음 켜기",
  "音乐延迟": "음악 지연 보정 (오프셋)",
  "音乐播放延迟补偿": "음악 지연 보정 (오프셋 ms)",
  "Music Delay": "음악 지연 보정 (오프셋)",
  "准度条": "판정 오차 바",
  "显示准度条": "판정 오차 바 표시",
  "Hit Error Meter": "판정 오차 바",
  "Show Hit Error Meter": "판정 오차 바 표시",
  "行星环": "행성 링 표시",
  "显示行星环": "행성 회전 링 표시",
  "Planet Ring": "행성 링 표시",
  "录制模式": "녹화 모드 (UI 숨김)",
  "Recording Mode": "녹화 모드 (UI 숨김)",
  "手动游玩": "직접 플레이",
  "自动播放": "자동 플레이",
  "不死模式": "실패 없음 (No-Fail)",
  "No Fail": "실패 없음 (No-Fail)",
  "宽松": "여유 (Lenient)",
  "Lenient": "여유 (Lenient)",
  "标准": "보통 (Normal)",
  "Normal": "보통 (Normal)",
  "严格": "엄격 (Strict)",
  "Strict": "엄격 (Strict)",

  // 파일 불러오기
  "打开谱面": "채보 열기 (.adofai / .zip)",
  "导入音频": "음악 파일 불러오기",
  "导入视频": "영상/장식 불러오기",
  "视频背景": "배경 영상 불러오기",
  "装饰图片": "장식 이미지 불러오기",
  "背景图片": "배경 이미지 불러오기",
  "查找": "찾기",
  "搜索": "검색",
  "首页": "홈",
  "编辑器": "플레이어",
  "开始使用": "시작하기",
}

const KO_PHRASE_REPLACERS: Array<[RegExp, string]> = [
  [/谱面/g, "채보"],
  [/砖块/g, "타일"],
  [/打拍音/g, "타격음"],
  [/准度条/g, "판정 바"],
  [/行星环/g, "행성 링"],
  [/抗锯齿/g, "안티앨리어싱"],
  [/渲染倍率/g, "해상도 배율"],
  [/目标帧率/g, "목표 프레임"],
  [/渲染器/g, "렌더러"],
  [/音乐延迟|延迟补偿/g, "음악 오프셋"],
  [/录制模式/g, "녹화 모드"],
  [/装饰物?/g, "배경 장식"],
  [/导入/g, "불러오기"],
  [/导出/g, "내보내기"],
  [/音频/g, "오디오"],
  [/视频/g, "영상"],
  [/加载中/g, "불러오는 중"],
  [/加载/g, "불러오기"],
  [/设置/g, "설정"],
  [/播放/g, "재생"],
  [/暂停/g, "일시정지"],
  [/手动/g, "수동"],
  [/自动/g, "자동"],
  [/开启/g, "켜짐"],
  [/关闭/g, "꺼짐"],
  [/启用/g, "사용"],
  [/禁用/g, "끄기"],
  [/显示/g, "표시"],
  [/隐藏/g, "숨김"],
  [/失败/g, "실패"],
  [/成功/g, "성공"],
]

export function translateToKorean(key: string, zhText?: string, enText?: string): string | null {
  if (key in KO_BY_KEY) {
    return KO_BY_KEY[key]
  }
  if (zhText && zhText in KO_EXACT_TEXT) {
    return KO_EXACT_TEXT[zhText]
  }
  if (enText && enText in KO_EXACT_TEXT) {
    return KO_EXACT_TEXT[enText]
  }
  // 영어 원문이 있으면 중국어 대신 읽을 수 있는 영어로 표시하되, 핵심 중국어 문구만 부분 번역
  if (enText && typeof enText === "string" && enText !== key) {
    return enText
  }
  if (zhText && typeof zhText === "string") {
    let converted = zhText
    for (const [pattern, replacement] of KO_PHRASE_REPLACERS) {
      converted = converted.replace(pattern, replacement)
    }
    return converted
  }
  return null
}
