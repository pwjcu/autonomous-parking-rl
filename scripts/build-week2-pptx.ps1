$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing

$templatePptx = "C:\Users\pwjcu\.gemini\antigravity\brain\e98e46aa-0e29-4520-b8d2-8b6329ba6fe7\scratch\original.pptx"
$modelsDir    = "C:\Users\pwjcu\.gemini\antigravity\scratch\autonomous-parking-rl\models"
$outPptx      = "C:\Users\pwjcu\.gemini\antigravity\brain\e98e46aa-0e29-4520-b8d2-8b6329ba6fe7\scratch\week2_submission.pptx"

$history = Get-Content -Raw -Encoding UTF8 (Join-Path $modelsDir "training_history.json") | ConvertFrom-Json
$evFixed = $history.evaluation.fixedProgression
$evSc    = $history.evaluation.byScenario

# 유틸: pt -> EMU (1pt = 12700 EMU, 슬라이드 = 960pt x 540pt)
function Emu([double]$pt) { return [long][Math]::Round($pt * 12700.0) }
function Esc([string]$s) { return [System.Security.SecurityElement]::Escape($s) }

$script:shapeId = 10
function NextId { $script:shapeId++; return $script:shapeId }

function Make-Rect {
    param([double]$x, [double]$y, [double]$w, [double]$h, [string]$fillHex, [string]$lineHex = "", [double]$linePt = 1.0)
    $id = NextId
    $lineXml = if ($lineHex) {
        "<a:ln w=`"$(Emu $linePt)`"><a:solidFill><a:srgbClr val=`"$lineHex`"/></a:solidFill></a:ln>"
    } else {
        "<a:ln><a:noFill/></a:ln>"
    }
    return @"
<p:sp>
  <p:nvSpPr><p:cNvPr id="$id" name="Rect$id"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="$(Emu $x)" y="$(Emu $y)"/><a:ext cx="$(Emu $w)" cy="$(Emu $h)"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    <a:solidFill><a:srgbClr val="$fillHex"/></a:solidFill>
    $lineXml
  </p:spPr>
</p:sp>
"@
}

function Make-TextBox {
    param(
        [double]$x, [double]$y, [double]$w, [double]$h,
        [string[]]$lines,
        [double]$sizePt = 13,
        [string]$colorHex = "102B24",
        [bool]$bold = $false,
        [string]$align = "l",
        [double]$lineSpcPct = 125
    )
    $id = NextId
    $sz = [int][Math]::Round($sizePt * 100)
    $bAttr = if ($bold) { "1" } else { "0" }
    $spc = [int][Math]::Round($lineSpcPct * 1000)
    $pList = foreach ($line in $lines) {
        $esc = Esc $line
        "<a:p><a:pPr algn=`"$align`"><a:lnSpc><a:spcPct val=`"$spc`"/></a:lnSpc></a:pPr><a:r><a:rPr lang=`"ko-KR`" sz=`"$sz`" b=`"$bAttr`" dirty=`"0`"><a:solidFill><a:srgbClr val=`"$colorHex`"/></a:solidFill><a:latin typeface=`"Malgun Gothic`"/><a:ea typeface=`"Malgun Gothic`"/><a:cs typeface=`"Malgun Gothic`"/></a:rPr><a:t xml:space=`"preserve`">$esc</a:t></a:r></a:p>"
    }
    $pXml = $pList -join ""
    return @"
<p:sp>
  <p:nvSpPr><p:cNvPr id="$id" name="Text$id"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
  <p:spPr>
    <a:xfrm><a:off x="$(Emu $x)" y="$(Emu $y)"/><a:ext cx="$(Emu $w)" cy="$(Emu $h)"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
    <a:noFill/>
  </p:spPr>
  <p:txBody>
    <a:bodyPr wrap="square" lIns="36000" tIns="18000" rIns="36000" bIns="18000"/>
    <a:lstStyle/>
    $pXml
  </p:txBody>
</p:sp>
"@
}

function Make-Image {
    param([string]$rId, [double]$x, [double]$y, [double]$maxW, [double]$maxH, [string]$imgPath)
    $id = NextId
    $img = [System.Drawing.Image]::FromFile($imgPath)
    $ratio = [double]$img.Width / [double]$img.Height
    $img.Dispose()
    $w = $maxW; $h = $w / $ratio
    if ($h -gt $maxH) { $h = $maxH; $w = $h * $ratio }
    $cx = $x + ($maxW - $w) / 2.0
    $cy = $y + ($maxH - $h) / 2.0
    return @"
<p:pic>
  <p:nvPicPr><p:cNvPr id="$id" name="Pic$id"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
  <p:blipFill><a:blip r:embed="$rId"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
  <p:spPr>
    <a:xfrm><a:off x="$(Emu $cx)" y="$(Emu $cy)"/><a:ext cx="$(Emu $w)" cy="$(Emu $h)"/></a:xfrm>
    <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
  </p:spPr>
</p:pic>
"@
}

function Make-SlideXml {
    param([string]$bgHex, [string]$shapesXml)
    return @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="$bgHex"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      $shapesXml
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>
"@
}

function Make-LightChrome {
    param([string]$title, [string]$subtitle, [string]$pageNum)
    $s = @()
    $s += Make-TextBox -x 46 -y 24 -w 868 -h 42 -lines @($title) -sizePt 26 -colorHex "102B24" -bold $true
    $s += Make-TextBox -x 46 -y 66 -w 868 -h 24 -lines @($subtitle) -sizePt 12.5 -colorHex "465B52"
    # 하단 구분선 + 푸터 (1주차 PPT 스타일 유지)
    $s += Make-Rect -x 46 -y 502 -w 868 -h 0.8 -fillHex "D4DDD7"
    $s += Make-TextBox -x 46 -y 508 -w 320 -h 22 -lines @("AUTONOMOUS PARKING RL  |  WEEK 2 REPORT") -sizePt 9.5 -colorHex "465B52" -bold $true
    $s += Make-TextBox -x 860 -y 508 -w 54 -h 22 -lines @($pageNum) -sizePt 10 -colorHex "465B52" -bold $true -align "r"
    return ($s -join "`n")
}

# 이미지 파일 경로
$imgProg  = Join-Path $modelsDir "img_progression.png"
$imgScen  = Join-Path $modelsDir "img_scenarios.png"
$imgCurve = Join-Path $modelsDir "img_learning_curve.png"
$imgBars  = Join-Path $modelsDir "img_benchmark_bars.png"

# =========================================================================
# 슬라이드 1: 표지 (Dark Emerald #102B24 - 1주차 표지와 동일 디자인 아이덴티티)
# =========================================================================
$s1 = @()
$s1 += Make-TextBox -x 50 -y 42 -w 500 -h 24 -lines @("2주차 서면 제출  ·  DQN 적용 및 피드백 반영 결과") -sizePt 13 -colorHex "A7D7C5" -bold $true
$s1 += Make-TextBox -x 50 -y 84 -w 860 -h 56 -lines @("2D 자동 주차 시뮬레이터  DQN 학습 및 확장") -sizePt 34 -colorHex "FFFFFF" -bold $true
$s1 += Make-TextBox -x 50 -y 148 -w 420 -h 28 -lines @("메타버스테크놀로지 8기 전치욱") -sizePt 14 -colorHex "D1E7DD"

# 좌측 3개 핵심 요약 항목
$s1 += Make-Rect -x 50 -y 202 -w 425 -h 1 -fillHex "2D5A4C"
$s1 += Make-TextBox -x 50 -y 210 -w 425 -h 24 -lines @("1. 1주차 환경에 DQN 실제 적용 및 학습 완료") -sizePt 13.5 -colorHex "FFFFFF" -bold $true
$s1 += Make-TextBox -x 50 -y 236 -w 425 -h 46 -lines @("경량 신경망(12→64→64→6)과 Experience Replay로", "고정 직각주차 성공률 $($evFixed.random.successRate)% → $($evFixed.ep2000.successRate)% 달성") -sizePt 11.5 -colorHex "CFE3DA"

$s1 += Make-Rect -x 50 -y 296 -w 425 -h 1 -fillHex "2D5A4C"
$s1 += Make-TextBox -x 50 -y 304 -w 425 -h 24 -lines @("2. 교수님 피드백 4종 주차 변수 추가 및 통합 학습") -sizePt 13.5 -colorHex "FFFFFF" -bold $true
$s1 += Make-TextBox -x 50 -y 330 -w 425 -h 46 -lines @("랜덤 빈칸, 2칸 연속 빈 공간, 이중주차 장애물, 평행주차 구현", "차량 기준 상대좌표(State 개선) + 5종 통합 DQN 학습 완료") -sizePt 11.5 -colorHex "CFE3DA"

$s1 += Make-Rect -x 50 -y 390 -w 425 -h 1 -fillHex "2D5A4C"
$s1 += Make-TextBox -x 50 -y 398 -w 425 -h 24 -lines @("3. 3주차 최종 시연 준비 완료") -sizePt 13.5 -colorHex "FFFFFF" -bold $true
$s1 += Make-TextBox -x 50 -y 424 -w 425 -h 52 -lines @("웹 시뮬레이터에 단계별 모델(100·500·2,000회·통합) 탑재", "실시간 6개 행동 Q값 및 학습 곡선 비교 시연 가능") -sizePt 11.5 -colorHex "CFE3DA"

# 우측 대표 미리보기 이미지 (학습 전/후 궤적)
$s1 += Make-Image -rId "rId2" -x 498 -y 198 -maxW 418 -maxH 272 -imgPath $imgProg
$s1 += Make-TextBox -x 498 -y 476 -w 418 -h 22 -lines @("1주차 랜덤 탐험 vs 2주차 DQN 단계별 실제 주행 궤적") -sizePt 10 -colorHex "A7D7C5" -align "c"
$slide1Xml = Make-SlideXml -bgHex "102B24" -shapesXml ($s1 -join "`n")

# =========================================================================
# 슬라이드 2: 교수님 피드백 반영 & 시뮬레이터 개발/개선 과정
# =========================================================================
$s2 = @()
$s2 += Make-LightChrome -title "교수님 피드백 반영 및 시뮬레이터 개선 과정" -subtitle "고정 1칸 주차의 한계를 넘어, 5종 주차 변수에 대응할 수 있도록 환경과 상태를 업그레이드했습니다." -pageNum "02"

# 왼쪽: 1주차 -> 2주차 핵심 변경 3단계
$s2 += Make-TextBox -x 46 -y 102 -w 420 -h 24 -lines @("시뮬레이터 · 강화학습 핵심 개선 사항") -sizePt 13.5 -colorHex "1C4B3E" -bold $true

$cards2L = @(
    @{ y = 132; t = "① 차량 기준(Ego-centric) 상태 좌표로 개선"; b = @("기존: 화면 절대 좌표(dx, dy) → 빈칸 위치가 바뀌면 학습 불안정", "개선: 차량 시점 기준 전·후 / 좌·우 상대 거리로 회전 변환", "효과: 12차원 입력 구조를 유지하면서 랜덤 자리·평행주차까지 일반화") },
    @{ y = 250; t = "② 보상 튜닝 (제자리 꼼수 차단)"; b = @("발견: 초기 각도 보너스가 시간 패널티보다 커서 칸 앞에서 맴도는 꼼수 우려", "개선: 각도 정렬이 '개선될 때만' 점수를 주는 변화량(Delta) 보상으로 변경", "효과: 주차칸 근처에서 지체하지 않고 빠르게 진입·정렬하도록 수렴") },
    @{ y = 368; t = "③ 행동 유지(4프레임) & 터미널 고속 학습"; b = @("60fps 매 프레임 결정 대신 4프레임 단위 결정(Frame Skip)으로 효율 향상", "화면 렌더링을 뺀 Node.js(scripts/train.js)로 수천 판을 수 분 내 학습", "학습된 가중치(.json)를 웹에 탑재해 즉시 비교 시연 가능") }
)
foreach ($c in $cards2L) {
    $s2 += Make-Rect -x 46 -y $c.y -w 424 -h 106 -fillHex "FFFFFF" -lineHex "D4DDD7"
    $s2 += Make-Rect -x 46 -y $c.y -w 5 -h 106 -fillHex "1C4B3E"
    $s2 += Make-TextBox -x 60 -y ($c.y + 8) -w 400 -h 24 -lines @($c.t) -sizePt 12 -colorHex "102B24" -bold $true
    $s2 += Make-TextBox -x 60 -y ($c.y + 34) -w 400 -h 66 -lines $c.b -sizePt 10.5 -colorHex "465B52"
}

# 오른쪽: 교수님 피드백 4종 변수 카드
$s2 += Make-TextBox -x 492 -y 102 -w 422 -h 24 -lines @("교수님 피드백 기반 추가된 4종 주차 변수") -sizePt 13.5 -colorHex "1C4B3E" -bold $true

$vars = @(
    @{ y = 132; tag = "변수 1"; t = "랜덤 빈칸 직각주차 (random_slot)"; d = "매 판마다 상단 5칸 중 목표 빈칸이 랜덤으로 바뀜 → 위치 암기가 아닌 센서·목표 기반 판단 강제" },
    @{ y = 222; tag = "변수 2"; t = "2칸 연속 빈 공간 (double_empty)"; d = "인접 2칸이 모두 비어 있어 회전 여유가 넓은 상황 → 더 가까운 빈칸을 동적으로 선택해 진입" },
    @{ y = 312; tag = "변수 3"; t = "이중주차 장애물 (double_parked)"; d = "통로 중간에 주황색 이중주차 차량 배치 → 8방향 센서로 장애물을 우회해 목표칸에 진입" },
    @{ y = 402; tag = "변수 4"; t = "평행주차 수평 정렬 (parallel)"; d = "앞뒤 차량 사이 가로 공간(목표 각도 0°/180°) → 직각(±90°)과 다른 수평 정렬 전략 검증" }
)
foreach ($v in $vars) {
    $s2 += Make-Rect -x 492 -y $v.y -w 422 -h 80 -fillHex "EAF1ED" -lineHex "C7D6CE"
    $s2 += Make-Rect -x 504 -y ($v.y + 10) -w 54 -h 20 -fillHex "102B24"
    $s2 += Make-TextBox -x 504 -y ($v.y + 10) -w 54 -h 20 -lines @($v.tag) -sizePt 9.5 -colorHex "FFFFFF" -bold $true -align "c"
    $s2 += Make-TextBox -x 566 -y ($v.y + 8) -w 338 -h 24 -lines @($v.t) -sizePt 12 -colorHex "102B24" -bold $true
    $s2 += Make-TextBox -x 504 -y ($v.y + 34) -w 400 -h 42 -lines @($v.d) -sizePt 10 -colorHex "334E44"
}
$slide2Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s2 -join "`n")

# =========================================================================
# 슬라이드 3: 5종 시나리오 실제 주행 시각화 이미지
# =========================================================================
$s3 = @()
$s3 += Make-LightChrome -title "피드백 반영 결과: 4종 추가 주차 변수 실제 주행" -subtitle "동일한 12차원 상태·6개 행동 DQN 통합 모델이 다양한 주차 형태에서 실제로 주차한 궤적입니다." -pageNum "03"
$s3 += Make-Image -rId "rId2" -x 46 -y 96 -maxW 868 -maxH 356 -imgPath $imgScen
$s3 += Make-Rect -x 46 -y 458 -w 868 -h 36 -fillHex "EAF1ED" -lineHex "C7D6CE"
$s3 += Make-TextBox -x 58 -y 464 -w 844 -h 26 -lines @("핵심 관찰: 주황색 이중주차 차량을 피해 우회하거나, 빈칸 위치·정렬 방향(직각/평행)이 달라져도 센서와 상대좌표로 경로를 스스로 생성함") -sizePt 11 -colorHex "102B24" -bold $true -align "c"
$slide3Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s3 -join "`n")

# =========================================================================
# 슬라이드 4: DQN 구현 구조 및 학습 파이프라인 (2주차 핵심 개발 과정)
# =========================================================================
$s4 = @()
$s4 += Make-LightChrome -title "DQN 구현 및 웹 시뮬레이터 통합 아키텍처" -subtitle "외부 라이브러리 없이 순수 JavaScript로 DQN을 구현해 터미널 학습과 브라우저 시연을 하나로 연결했습니다." -pageNum "04"

# 상단 파이프라인 4박스
$steps4 = @(
    @{ x = 46;  n = "STEP 1"; t = "공용 환경 (src/env.js)"; d = "5종 시나리오 물리·충돌·8방향 센서·보상 계산" },
    @{ x = 269; n = "STEP 2"; t = "경량 DQN (src/dqn.js)"; d = "12→64→64→6 MLP, Replay Buffer, Target Net" },
    @{ x = 492; n = "STEP 3"; t = "고속 학습 (train.js)"; d = "Node.js 화면 없이 2,000~3,000판 학습 후 .json 저장" },
    @{ x = 715; n = "STEP 4"; t = "웹 시연 (index.html)"; d = "단계별 모델 비교, 실시간 Q값 막대, 학습 그래프" }
)
foreach ($st in $steps4) {
    $s4 += Make-Rect -x $st.x -y 106 -w 199 -h 118 -fillHex "FFFFFF" -lineHex "C7D6CE"
    $s4 += Make-Rect -x $st.x -y 106 -w 199 -h 26 -fillHex "102B24"
    $s4 += Make-TextBox -x $st.x -y 109 -w 199 -h 20 -lines @($st.n) -sizePt 10 -colorHex "A7D7C5" -bold $true -align "c"
    $s4 += Make-TextBox -x ($st.x + 10) -y 138 -w 179 -h 24 -lines @($st.t) -sizePt 11.5 -colorHex "102B24" -bold $true
    $s4 += Make-TextBox -x ($st.x + 10) -y 164 -w 179 -h 52 -lines @($st.d) -sizePt 10 -colorHex "465B52"
}
foreach ($ax in @(248, 471, 694)) {
    $s4 += Make-TextBox -x $ax -y 150 -w 18 -h 26 -lines @("→") -sizePt 16 -colorHex "1C4B3E" -bold $true -align "c"
}

# 하단 좌/우 설명 카드: DQN 적용 핵심 원리 + 웹 UI 변화
$s4 += Make-Rect -x 46 -y 248 -w 424 -h 236 -fillHex "FFFFFF" -lineHex "D4DDD7"
$s4 += Make-TextBox -x 62 -y 260 -w 392 -h 26 -lines @("DQN 안정화 핵심 설계 (수식 없이 이해하기)") -sizePt 13 -colorHex "1C4B3E" -bold $true
$s4 += Make-TextBox -x 62 -y 292 -w 392 -h 180 -lines @(
    "• Double DQN + Target Network: 점수(Q값)를 과대평가해 학습이 튀는 현상을 막기 위해 기준 신경망을 천천히 업데이트(Soft Update)",
    "• Experience Replay (버퍼 60,000개): 과거 주행 경험을 랜덤으로 뽑아 복습해 연속 프레임 편향 제거",
    "• Huber Loss + Adam: 충돌(-100)이나 성공(+200)처럼 큰 보상 변화에서도 기울기가 폭발하지 않도록 안정화",
    "• ε-greedy 감소 (1.0 → 0.05): 초반 100% 탐험으로 경로를 찾고, 후반엔 학습된 최고 Q값 행동 활용"
) -sizePt 10.5 -colorHex "334E44" -lineSpcPct 132

$s4 += Make-Rect -x 490 -y 248 -w 424 -h 236 -fillHex "EAF1ED" -lineHex "C7D6CE"
$s4 += Make-TextBox -x 506 -y 260 -w 392 -h 26 -lines @("2주차 웹 시뮬레이터 UI 업그레이드") -sizePt 13 -colorHex "1C4B3E" -bold $true
$s4 += Make-TextBox -x 506 -y 292 -w 392 -h 180 -lines @(
    "• 5종 주차 시나리오 즉시 전환 버튼 (고정·랜덤·2칸·이중주차·평행)",
    "• 4가지 시연 모드: 직접 운전 / 랜덤(1주차) / DQN 단계별 시연 / 브라우저 실시간 학습(최대 15배속)",
    "• 실시간 6개 행동별 Q값 막대: AI가 지금 어떤 행동에 가장 높은 점수를 주는지 눈으로 직접 확인",
    "• 하단 학습 곡선 그래프: 저장된 2,000·3,000회 학습 기록과 브라우저 실시간 학습 곡선 비교 지원"
) -sizePt 10.5 -colorHex "334E44" -lineSpcPct 132
$slide4Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s4 -join "`n")

# =========================================================================
# 슬라이드 5: 강화학습 전 vs 후 (1주차 랜덤 vs 2주차 DQN 100·500·2,000회 궤적)
# =========================================================================
$s5 = @()
$s5 += Make-LightChrome -title "강화학습 적용 전 · 후 변화: 단계별 주행 궤적 비교" -subtitle "학습 횟수가 쌓일수록 무작위 충돌에서 목표 진입, 그리고 정밀 정렬 주차로 행동이 진화합니다." -pageNum "05"
$s5 += Make-Image -rId "rId2" -x 46 -y 96 -maxW 868 -maxH 356 -imgPath $imgProg
$s5 += Make-Rect -x 46 -y 458 -w 868 -h 36 -fillHex "102B24"
$s5 += Make-TextBox -x 58 -y 464 -w 844 -h 26 -lines @("고정 직각주차 평가(40회):  랜덤 $($evFixed.random.successRate)%  →  100회 $($evFixed.ep100.successRate)%  →  500회 $($evFixed.ep500.successRate)%  →  2,000회 $($evFixed.ep2000.successRate)% (평균 보상 $($evFixed.random.avgReward) → $($evFixed.ep2000.avgReward))") -sizePt 11 -colorHex "FFFFFF" -bold $true -align "c"
$slide5Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s5 -join "`n")

# =========================================================================
# 슬라이드 6: 실제 학습 곡선 (에피소드별 평균 보상 · 성공률)
# =========================================================================
$s6 = @()
$s6 += Make-LightChrome -title "실제 학습 곡선: 에피소드별 보상과 성공률 변화" -subtitle "탐험(ε)이 줄고 경험이 쌓이면서 성공률과 평균 보상이 함께 상승하는 전형적인 강화학습 수렴 패턴을 확인했습니다." -pageNum "06"
$s6 += Make-Image -rId "rId2" -x 46 -y 96 -maxW 868 -maxH 314 -imgPath $imgCurve

# 하단 3단계 해석 카드
$phases = @(
    @{ x = 46;  t = "초반 탐험기 (Ep 1 ~ 200)"; d = "ε가 높아 무작위 주행과 충돌이 잦지만, Replay Buffer에 다양한 거리·충돌 경험이 축적되는 구간" },
    @{ x = 342; t = "급성장기 (Ep 200 ~ 600)"; d = "목표칸 접근 보상과 최초 주차 성공(+200)을 연결 지으며 성공률과 평균 보상이 급격히 상승" },
    @{ x = 638; t = "안정·수렴기 (Ep 800 이후)"; d = "ε가 0.05 근처로 낮아지며 불필요한 움직임이 줄고, 짧은 스텝으로 안정적인 정밀 주차 유지" }
)
foreach ($ph in $phases) {
    $s6 += Make-Rect -x $ph.x -y 418 -w 276 -h 76 -fillHex "FFFFFF" -lineHex "D4DDD7"
    $s6 += Make-TextBox -x ($ph.x + 10) -y 424 -w 256 -h 22 -lines @($ph.t) -sizePt 11 -colorHex "1C4B3E" -bold $true
    $s6 += Make-TextBox -x ($ph.x + 10) -y 446 -w 256 -h 44 -lines @($ph.d) -sizePt 9.5 -colorHex "465B52"
}
$slide6Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s6 -join "`n")

# =========================================================================
# 슬라이드 7: 핵심 비교 분석 — 왜 이런 차이가 나는가? (과적합 vs 일반화)
# =========================================================================
$s7 = @()
$s7 += Make-LightChrome -title "DQN 적용 차이 분석: 고정 전용 모델 vs 5종 통합 모델" -subtitle "고정 자리만 배운 AI와 5종 변수를 함께 배운 AI를 각 시나리오에서 40회씩 공정 평가했습니다." -pageNum "07"
$s7 += Make-Image -rId "rId2" -x 46 -y 94 -maxW 868 -maxH 288 -imgPath $imgBars

# 하단 '왜 그렇게 되는지' 3개 핵심 원인 카드
$reasons = @(
    @{ x = 46;  c = "64748B"; t = "1주차 랜덤 (ε = 1.0): 왜 0%인가?"; d = "상태를 보지 않고 행동을 무작위로 고르므로 벽·차량 충돌이 반복되며, ±8° 정밀 주차에 도달하지 못함 (평균 보상 약 -110)" },
    @{ x = 342; c = "0284C7"; t = "고정 전용 DQN: 상대좌표 효과와 한계"; d = "차량 기준 상대좌표 덕분에 랜덤 빈칸($($evSc.random_slot.fixedOnlyDqn.successRate)%)·2칸($($evSc.double_empty.fixedOnlyDqn.successRate)%)은 일반화했으나, 미경험 형태인 이중주차(0%)·평행(0%)은 실패" },
    @{ x = 638; c = "16A34A"; t = "5종 통합 DQN: 다양한 변수 일반화"; d = "5종 환경을 함께 학습해 직각($($evSc.fixed.multiDqn.successRate)%)·랜덤($($evSc.random_slot.multiDqn.successRate)%)을 유지하면서 이중주차($($evSc.double_parked.multiDqn.successRate)%)·평행주차($($evSc.parallel.multiDqn.successRate)%)까지 대응" }
)
foreach ($rs in $reasons) {
    $s7 += Make-Rect -x $rs.x -y 390 -w 276 -h 104 -fillHex "FFFFFF" -lineHex "D4DDD7"
    $s7 += Make-Rect -x $rs.x -y 390 -w 276 -h 5 -fillHex $rs.c
    $s7 += Make-TextBox -x ($rs.x + 10) -y 400 -w 256 -h 24 -lines @($rs.t) -sizePt 10.5 -colorHex "102B24" -bold $true
    $s7 += Make-TextBox -x ($rs.x + 10) -y 425 -w 256 -h 64 -lines @($rs.d) -sizePt 9.5 -colorHex "465B52"
}
$slide7Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s7 -join "`n")

# =========================================================================
# 슬라이드 8: 2주차 완료 현황 및 3주차 최종 발표 시연 계획
# =========================================================================
$s8 = @()
$s8 += Make-LightChrome -title "2주차 완료 요약 및 3주차 최종 시연 계획" -subtitle "3주차에는 완성된 웹 시뮬레이터로 1주차(학습 전)와 2주차(학습 후)를 라이브로 비교 시연하고 원인을 설명합니다." -pageNum "08"

$s8 += Make-Rect -x 46 -y 106 -w 422 -h 324 -fillHex "FFFFFF" -lineHex "D4DDD7"
$s8 += Make-Rect -x 46 -y 106 -w 422 -h 34 -fillHex "102B24"
$s8 += Make-TextBox -x 60 -y 113 -w 394 -h 22 -lines @("2주차 완료 항목 (서면 제출 기준)") -sizePt 12.5 -colorHex "FFFFFF" -bold $true
$s8 += Make-TextBox -x 62 -y 154 -w 390 -h 264 -lines @(
    "✓ 교수님 피드백 4종 주차 변수 구현 완료",
    "   (랜덤 빈칸 · 2칸 연속 빈 공간 · 이중주차 · 평행주차)",
    "✓ 차량 시점(Ego-centric) 12차원 상태 & 보상 튜닝 완료",
    "✓ 순수 JS DQN(src/dqn.js) 및 고속 학습(scripts/train.js) 구현",
    "✓ 단계별 모델 저장 (ep_100 / ep_500 / ep_2000 / multi)",
    "✓ 시나리오 전환 · 실시간 Q값 · 학습 그래프 웹 UI 통합"
) -sizePt 11.5 -colorHex "334E44" -lineSpcPct 145

$s8 += Make-Rect -x 492 -y 106 -w 422 -h 324 -fillHex "EAF1ED" -lineHex "C7D6CE"
$s8 += Make-Rect -x 492 -y 106 -w 422 -h 34 -fillHex "1C4B3E"
$s8 += Make-TextBox -x 506 -y 113 -w 394 -h 22 -lines @("3주차 최종 발표(10분) 라이브 시연 구성") -sizePt 12.5 -colorHex "FFFFFF" -bold $true
$s8 += Make-TextBox -x 508 -y 154 -w 390 -h 264 -lines @(
    "1. 학습 전 vs 후 즉시 비교 (3분)",
    "   1주차 랜덤(ε=1.0) → 100회 → 500회 → 2,000회 버튼 전환 시연",
    "2. 실시간 Q값으로 AI 판단 원리 설명 (2분)",
    "   주차칸 앞에서 왜 후진/조향 Q값이 1등이 되는지 실시간 해설",
    "3. 피드백 4종 변수 대응 시연 & 과적합 vs 일반화 설명 (3분)",
    "   고정 전용 AI vs 5종 통합 AI의 랜덤 빈칸·이중주차·평행주차 비교",
    "4. 브라우저 실시간 학습(15배속) 및 Q&A (2분)"
) -sizePt 11 -colorHex "102B24" -lineSpcPct 136

$s8 += Make-Rect -x 46 -y 446 -w 868 -h 42 -fillHex "102B24"
$s8 += Make-TextBox -x 60 -y 455 -w 840 -h 24 -lines @("웹 라이브 시연 주소 :  https://pwjcu.github.io/autonomous-parking-rl/   (3주차 시연 시 QR 코드 추가 예정)") -sizePt 11.5 -colorHex "A7D7C5" -bold $true -align "c"
$slide8Xml = Make-SlideXml -bgHex "F4F6F3" -shapesXml ($s8 -join "`n")

# =========================================================================
# 템플릿(original.pptx)의 마스터/테마/레이아웃을 재사용해 깨끗한 8슬라이드 PPTX 조립
# =========================================================================
if (Test-Path $outPptx) { Remove-Item $outPptx -Force }
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$srcZip = [System.IO.Compression.ZipFile]::OpenRead($templatePptx)
$dstZip = [System.IO.Compression.ZipFile]::Open($outPptx, [System.IO.Compression.ZipArchiveMode]::Create)

try {
    # 1) 마스터/레이아웃/테마/공통 설정 복사 (기존 slide*, notesSlide*, presentation.xml*, [Content_Types].xml 제외)
    foreach ($entry in $srcZip.Entries) {
        if ($entry.FullName -match '^ppt/slides/' -or
            $entry.FullName -match '^ppt/notesSlides/' -or
            $entry.FullName -eq 'ppt/presentation.xml' -or
            $entry.FullName -eq 'ppt/_rels/presentation.xml.rels' -or
            $entry.FullName -eq '[Content_Types].xml') {
            continue
        }
        $newEntry = $dstZip.CreateEntry($entry.FullName, [System.IO.Compression.CompressionLevel]::Optimal)
        $inStream = $entry.Open()
        $outStream = $newEntry.Open()
        $inStream.CopyTo($outStream)
        $outStream.Close()
        $inStream.Close()
    }

    function Write-ZipText($zip, [string]$name, [string]$text) {
        $e = $zip.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
        $w = New-Object System.IO.StreamWriter($e.Open(), $utf8NoBom)
        $w.Write($text)
        $w.Close()
    }

    function Write-ZipFile($zip, [string]$name, [string]$filePath) {
        $e = $zip.CreateEntry($name, [System.IO.Compression.CompressionLevel]::Optimal)
        $bytes = [System.IO.File]::ReadAllBytes($filePath)
        $s = $e.Open()
        $s.Write($bytes, 0, $bytes.Length)
        $s.Close()
    }

    # 2) 이미지 4장 추가
    Write-ZipFile $dstZip "ppt/media/image1.png" $imgProg
    Write-ZipFile $dstZip "ppt/media/image2.png" $imgScen
    Write-ZipFile $dstZip "ppt/media/image3.png" $imgCurve
    Write-ZipFile $dstZip "ppt/media/image4.png" $imgBars

    # 3) 8개 슬라이드 XML 및 관계(.rels) 기록
    $slidesData = @(
        @{ num = 1; xml = $slide1Xml; img = "image1.png" },
        @{ num = 2; xml = $slide2Xml; img = $null },
        @{ num = 3; xml = $slide3Xml; img = "image2.png" },
        @{ num = 4; xml = $slide4Xml; img = $null },
        @{ num = 5; xml = $slide5Xml; img = "image1.png" },
        @{ num = 6; xml = $slide6Xml; img = "image3.png" },
        @{ num = 7; xml = $slide7Xml; img = "image4.png" },
        @{ num = 8; xml = $slide8Xml; img = $null }
    )

    foreach ($sd in $slidesData) {
        $n = $sd.num
        Write-ZipText $dstZip "ppt/slides/slide$n.xml" $sd.xml
        $imgRel = if ($sd.img) {
            "<Relationship Id=`"rId2`" Type=`"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image`" Target=`"../media/$($sd.img)`"/>"
        } else { "" }
        $relsXml = "<?xml version=`"1.0`" encoding=`"UTF-8`" standalone=`"yes`"?><Relationships xmlns=`"http://schemas.openxmlformats.org/package/2006/relationships`"><Relationship Id=`"rId1`" Type=`"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout`" Target=`"../slideLayouts/slideLayout6.xml`"/>$imgRel</Relationships>"
        Write-ZipText $dstZip "ppt/slides/_rels/slide$n.xml.rels" $relsXml
    }

    # 4) presentation.xml 및 presentation.xml.rels
    $sldIdList = (1..8 | ForEach-Object { "<p:sldId id=`"$(255 + $_)`" r:id=`"rId$(1 + $_)`"/>" }) -join ""
    $presXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:notesMasterIdLst><p:notesMasterId r:id="rId10"/></p:notesMasterIdLst>
  <p:sldIdLst>$sldIdList</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>
"@
    Write-ZipText $dstZip "ppt/presentation.xml" $presXml

    $slideRels = (1..8 | ForEach-Object { "<Relationship Id=`"rId$(1 + $_)`" Type=`"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide`" Target=`"slides/slide$_.xml`"/>" }) -join ""
    $presRelsXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  $slideRels
  <Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>
  <Relationship Id="rId11" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>
  <Relationship Id="rId12" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>
  <Relationship Id="rId13" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  <Relationship Id="rId14" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>
</Relationships>
"@
    Write-ZipText $dstZip "ppt/_rels/presentation.xml.rels" $presRelsXml

    # 5) [Content_Types].xml
    $slideOverrides = (1..8 | ForEach-Object { "<Override PartName=`"/ppt/slides/slide$_.xml`" ContentType=`"application/vnd.openxmlformats-officedocument.presentationml.slide+xml`"/>" }) -join ""
    $layoutOverrides = (1..6 | ForEach-Object { "<Override PartName=`"/ppt/slideLayouts/slideLayout$_.xml`" ContentType=`"application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml`"/>" }) -join ""
    $ctXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>
  $layoutOverrides
  $slideOverrides
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>
  <Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>
  <Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>
"@
    Write-ZipText $dstZip "[Content_Types].xml" $ctXml
} finally {
    $srcZip.Dispose()
    $dstZip.Dispose()
}

Write-Output "[DONE] Week 2 PPTX created -> $outPptx"
