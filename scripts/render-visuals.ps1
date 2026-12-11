$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$modelsDir = "C:\Users\pwjcu\.gemini\antigravity\scratch\autonomous-parking-rl\models"
$history = Get-Content -Raw -Encoding UTF8 (Join-Path $modelsDir "training_history.json") | ConvertFrom-Json
$rollouts = Get-Content -Raw -Encoding UTF8 (Join-Path $modelsDir "rollouts.json") | ConvertFrom-Json

function New-Color([string]$hex, [int]$alpha = 255) {
    $c = [System.Drawing.ColorTranslator]::FromHtml($hex)
    return [System.Drawing.Color]::FromArgb($alpha, $c.R, $c.G, $c.B)
}

function Draw-ParkingScene {
    param(
        [System.Drawing.Graphics]$g,
        [object]$rollout,
        [float]$ox,
        [float]$oy,
        [float]$boxW,
        [float]$boxH,
        [string]$title,
        [string]$subtitle
    )

    $headerH = 38
    $bgBrush = New-Object System.Drawing.SolidBrush (New-Color "#102821")
    $g.FillRectangle($bgBrush, $ox, $oy, $boxW, $boxH)

    # 헤더
    $titleFont = New-Object System.Drawing.Font("Malgun Gothic", 12, [System.Drawing.FontStyle]::Bold)
    $subFont = New-Object System.Drawing.Font("Malgun Gothic", 9.5, [System.Drawing.FontStyle]::Regular)
    $whiteBrush = New-Object System.Drawing.SolidBrush (New-Color "#F1F5F9")
    $mutedBrush = New-Object System.Drawing.SolidBrush (New-Color "#94A3B8")
    $g.DrawString($title, $titleFont, $whiteBrush, ($ox + 10), ($oy + 6))

    $statusColor = if ($rollout.status -eq "success") { "#4ADE80" } elseif ($rollout.status -eq "collision") { "#F87171" } else { "#FACC15" }
    $statusBrush = New-Object System.Drawing.SolidBrush (New-Color $statusColor)
    $g.DrawString($subtitle, $subFont, $statusBrush, ($ox + 10), ($oy + 22))

    # 스케일 계산
    $pad = 8
    $availW = $boxW - $pad * 2
    $availH = $boxH - $headerH - $pad * 2
    $scale = [Math]::Min($availW / [double]$rollout.width, $availH / [double]$rollout.height)
    $sx = $ox + ($boxW - $rollout.width * $scale) / 2.0
    $sy = $oy + $headerH + ($availH - $rollout.height * $scale) / 2.0

    # 아스팔트
    $roadBrush = New-Object System.Drawing.SolidBrush (New-Color "#162E27")
    $g.FillRectangle($roadBrush, [float]$sx, [float]$sy, [float]($rollout.width * $scale), [float]($rollout.height * $scale))

    # 외벽
    $wallPen = New-Object System.Drawing.Pen (New-Color "#52796F"), 1.5
    $wm = $rollout.wallMargin
    $g.DrawRectangle($wallPen, [float]($sx + $wm * $scale), [float]($sy + $wm * $scale), [float](($rollout.width - $wm * 2) * $scale), [float](($rollout.height - $wm * 2) * $scale))

    # 주차 구획
    $bayPen = New-Object System.Drawing.Pen (New-Color "#84A98C" 110), 1
    $targetPen = New-Object System.Drawing.Pen (New-Color "#4ADE80"), 2
    $targetFill = New-Object System.Drawing.SolidBrush (New-Color "#22C55E" 45)
    $pFont = New-Object System.Drawing.Font("Malgun Gothic", 10, [System.Drawing.FontStyle]::Bold)
    $pBrush = New-Object System.Drawing.SolidBrush (New-Color "#4ADE80" 180)

    foreach ($bay in $rollout.bays) {
        $bx = [float]($sx + $bay.x * $scale)
        $by = [float]($sy + $bay.y * $scale)
        $bw = [float]($bay.w * $scale)
        $bh = [float]($bay.h * $scale)
        if ($bay.isTarget) {
            $g.FillRectangle($targetFill, $bx, $by, $bw, $bh)
            $g.DrawRectangle($targetPen, $bx, $by, $bw, $bh)
            $g.DrawString("P", $pFont, $pBrush, [float]($sx + ($bay.cx - 8) * $scale), [float]($sy + ($bay.cy - 10) * $scale))
        } else {
            $g.DrawRectangle($bayPen, $bx, $by, $bw, $bh)
        }
    }

    # 장애물 차량
    foreach ($obs in $rollout.obstacles) {
        $state = $g.Save()
        $g.TranslateTransform([float]($sx + $obs.cx * $scale), [float]($sy + $obs.cy * $scale))
        $g.RotateTransform([float]($obs.angle * 180.0 / [Math]::PI))
        $colHex = if ($obs.isDoubleParked) { "#F97316" } else { "#52796F" }
        $obsBrush = New-Object System.Drawing.SolidBrush (New-Color $colHex)
        $cw = [float]($obs.length * $scale)
        $ch = [float]($obs.width * $scale)
        $g.FillRectangle($obsBrush, -$cw / 2, -$ch / 2, $cw, $ch)
        $g.Restore($state)
    }

    # 이동 궤적 (점선)
    if ($rollout.points.Count -gt 1) {
        $trailPen = New-Object System.Drawing.Pen (New-Color "#38BDF8" 210), 2
        $trailPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash
        $pts = New-Object 'System.Drawing.PointF[]' $rollout.points.Count
        for ($i = 0; $i -lt $rollout.points.Count; $i++) {
            $pts[$i] = New-Object System.Drawing.PointF ([float]($sx + $rollout.points[$i].x * $scale)), ([float]($sy + $rollout.points[$i].y * $scale))
        }
        $g.DrawLines($trailPen, $pts)

        # 시작점 원
        $startBrush = New-Object System.Drawing.SolidBrush (New-Color "#94A3B8")
        $g.FillEllipse($startBrush, ($pts[0].X - 4), ($pts[0].Y - 4), 8, 8)
    }

    # 최종 센서선
    foreach ($s in $rollout.sensors) {
        $scol = if ($s.normalized -lt 0.25) { "#EF4444" } elseif ($s.normalized -lt 0.55) { "#EAB308" } else { "#4ADE80" }
        $sPen = New-Object System.Drawing.Pen (New-Color $scol 130), 1
        $g.DrawLine($sPen,
            [float]($sx + $rollout.finalCar.x * $scale),
            [float]($sy + $rollout.finalCar.y * $scale),
            [float]($sx + $s.hitX * $scale),
            [float]($sy + $s.hitY * $scale))
    }

    # 최종 차량
    $cState = $g.Save()
    $g.TranslateTransform([float]($sx + $rollout.finalCar.x * $scale), [float]($sy + $rollout.finalCar.y * $scale))
    $g.RotateTransform([float]($rollout.finalCar.angle * 180.0 / [Math]::PI))
    $carHex = if ($rollout.status -eq "success") { "#22C55E" } elseif ($rollout.status -eq "collision") { "#EF4444" } else { "#38BDF8" }
    $carBrush = New-Object System.Drawing.SolidBrush (New-Color $carHex)
    $carPen = New-Object System.Drawing.Pen (New-Color "#FFFFFF"), 1.5
    $cl = [float]($rollout.carSpec.length * $scale)
    $cw2 = [float]($rollout.carSpec.width * $scale)
    $g.FillRectangle($carBrush, -$cl / 2, -$cw2 / 2, $cl, $cw2)
    $g.DrawRectangle($carPen, -$cl / 2, -$cw2 / 2, $cl, $cw2)
    # 전방 표시
    $headBrush = New-Object System.Drawing.SolidBrush (New-Color "#FEF08A")
    $g.FillRectangle($headBrush, ($cl / 2 - 3), (-$cw2 / 2 + 2), 3, 4)
    $g.FillRectangle($headBrush, ($cl / 2 - 3), ($cw2 / 2 - 6), 3, 4)
    $g.Restore($cState)

    # 외곽 테두리
    $borderPen = New-Object System.Drawing.Pen (New-Color "#2D5A4C"), 1.5
    $g.DrawRectangle($borderPen, $ox, $oy, $boxW, $boxH)
}

# =========================================================================
# 1. 학습 곡선 PNG (고정 2,000회 + 5종 통합 3,000회)
# =========================================================================
function Render-LearningCurves {
    $bmp = New-Object System.Drawing.Bitmap 1400, 560
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear((New-Color "#F4F6F3"))

    $panels = @(
        @{ title = "고정 직각주차 DQN 학습 곡선 (2,000 에피소드)"; data = $history.fixedHistory; ox = 24; w = 664 },
        @{ title = "5종 시나리오 통합 DQN 학습 곡선 (3,000 에피소드)"; data = $history.multiHistory; ox = 712; w = 664 }
    )

    $tFont = New-Object System.Drawing.Font("Malgun Gothic", 13.5, [System.Drawing.FontStyle]::Bold)
    $lFont = New-Object System.Drawing.Font("Malgun Gothic", 10, [System.Drawing.FontStyle]::Regular)
    $darkBrush = New-Object System.Drawing.SolidBrush (New-Color "#102B24")
    $mutedBrush = New-Object System.Drawing.SolidBrush (New-Color "#465B52")
    $cardBrush = New-Object System.Drawing.SolidBrush (New-Color "#FFFFFF")
    $cardPen = New-Object System.Drawing.Pen (New-Color "#D4DDD7"), 1.5

    foreach ($p in $panels) {
        $ox = $p.ox; $oy = 16; $w = $p.w; $h = 528
        $g.FillRectangle($cardBrush, $ox, $oy, $w, $h)
        $g.DrawRectangle($cardPen, $ox, $oy, $w, $h)
        $g.DrawString($p.title, $tFont, $darkBrush, ($ox + 18), ($oy + 16))

        # 범례
        $g.FillEllipse((New-Object System.Drawing.SolidBrush (New-Color "#16A34A")), ($ox + 20), ($oy + 48), 10, 10)
        $g.DrawString("최근 50판 성공률 (%)", $lFont, $mutedBrush, ($ox + 36), ($oy + 45))
        $g.FillEllipse((New-Object System.Drawing.SolidBrush (New-Color "#0284C7")), ($ox + 200), ($oy + 48), 10, 10)
        $g.DrawString("최근 50판 평균 보상", $lFont, $mutedBrush, ($ox + 216), ($oy + 45))

        $pl = $ox + 58; $pt = $oy + 78; $pw = $w - 114; $ph = $h - 126
        $gridPen = New-Object System.Drawing.Pen (New-Color "#E2E8F0"), 1
        for ($gi = 0; $gi -le 4; $gi++) {
            $gy = $pt + ($ph * $gi / 4.0)
            $g.DrawLine($gridPen, $pl, $gy, ($pl + $pw), $gy)
            $pctLabel = "$(100 - $gi * 25)%"
            $g.DrawString($pctLabel, $lFont, (New-Object System.Drawing.SolidBrush (New-Color "#16A34A")), ($pl + $pw + 6), ($gy - 8))
        }

        $data = $p.data
        $maxEp = [double]$data[$data.Count - 1].episode
        $minR = -120.0; $maxR = 400.0
        for ($gi = 0; $gi -le 4; $gi++) {
            $gy = $pt + ($ph * $gi / 4.0)
            $rVal = [Math]::Round($maxR - ($maxR - $minR) * $gi / 4.0)
            $g.DrawString("$rVal", $lFont, (New-Object System.Drawing.SolidBrush (New-Color "#0284C7")), ($ox + 12), ($gy - 8))
        }

        $rewPts = New-Object 'System.Drawing.PointF[]' $data.Count
        $winPts = New-Object 'System.Drawing.PointF[]' $data.Count
        for ($i = 0; $i -lt $data.Count; $i++) {
            $x = [float]($pl + ([double]$data[$i].episode / $maxEp) * $pw)
            $rNorm = [Math]::Max(0.0, [Math]::Min(1.0, ([double]$data[$i].avgReward50 - $minR) / ($maxR - $minR)))
            $wNorm = [Math]::Max(0.0, [Math]::Min(1.0, [double]$data[$i].successRate50 / 100.0))
            $rewPts[$i] = New-Object System.Drawing.PointF $x, ([float]($pt + $ph - $rNorm * $ph))
            $winPts[$i] = New-Object System.Drawing.PointF $x, ([float]($pt + $ph - $wNorm * $ph))
        }

        $rewPen = New-Object System.Drawing.Pen (New-Color "#0284C7"), 2.5
        $winPen = New-Object System.Drawing.Pen (New-Color "#16A34A"), 3.0
        $g.DrawLines($rewPen, $rewPts)
        $g.DrawLines($winPen, $winPts)

        # X축 라벨
        foreach ($tick in @(0, 0.25, 0.5, 0.75, 1.0)) {
            $tx = [float]($pl + $pw * $tick)
            $epNum = [Math]::Round($maxEp * $tick)
            $g.DrawString("Ep $epNum", $lFont, $mutedBrush, ($tx - 18), ($pt + $ph + 10))
        }
    }

    $out = Join-Path $modelsDir "img_learning_curve.png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "[OK] $out"
}

# =========================================================================
# 2. 학습 단계별 궤적 비교 PNG (랜덤 vs 100회 vs 500회 vs 2,000회)
# =========================================================================
function Render-Progression {
    $bmp = New-Object System.Drawing.Bitmap 1360, 760
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear((New-Color "#F4F6F3"))

    $items = @(
        @{ key = "random"; title = "1주차: 랜덤 탐험 (ε = 1.0)"; ox = 16; oy = 16 },
        @{ key = "ep100";  title = "2주차: DQN 100회 (초보)";   ox = 690; oy = 16 },
        @{ key = "ep500";  title = "2주차: DQN 500회 (중수)";   ox = 16; oy = 388 },
        @{ key = "ep2000"; title = "2주차: DQN 2,000회 (고수)"; ox = 690; oy = 388 }
    )
    $statusMap = @{ success = "주차 성공"; collision = "충돌 종료"; timeout = "시간 초과" }

    foreach ($it in $items) {
        $r = $rollouts.progression.($it.key)
        $st = $statusMap[$r.status]
        $sub = "$st | $($r.steps) 스텝 | 누적 보상 $($r.totalReward)"
        Draw-ParkingScene -g $g -rollout $r -ox $it.ox -oy $it.oy -boxW 654 -boxH 356 -title $it.title -subtitle $sub
    }

    $out = Join-Path $modelsDir "img_progression.png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "[OK] $out"
}

# =========================================================================
# 3. 교수님 피드백 4종 추가 시나리오 실제 주행 궤적 PNG
# =========================================================================
function Render-Scenarios {
    $bmp = New-Object System.Drawing.Bitmap 1360, 760
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear((New-Color "#F4F6F3"))

    $items = @(
        @{ key = "random_slot";   title = "피드백 ① 랜덤 빈칸 직각주차";     ox = 16;  oy = 16 },
        @{ key = "double_empty";  title = "피드백 ② 2칸 연속 빈 공간";       ox = 690; oy = 16 },
        @{ key = "double_parked"; title = "피드백 ③ 이중주차 장애물 회피";   ox = 16;  oy = 388 },
        @{ key = "parallel";      title = "피드백 ④ 평행주차 (수평 정렬)";   ox = 690; oy = 388 }
    )
    $statusMap = @{ success = "주차 성공"; collision = "충돌 종료"; timeout = "시간 초과" }

    foreach ($it in $items) {
        $r = $rollouts.scenarios.($it.key)
        $st = $statusMap[$r.status]
        $sub = "통합 DQN 시연 | $st | $($r.steps) 스텝 | 보상 $($r.totalReward)"
        Draw-ParkingScene -g $g -rollout $r -ox $it.ox -oy $it.oy -boxW 654 -boxH 356 -title $it.title -subtitle $sub
    }

    $out = Join-Path $modelsDir "img_scenarios.png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "[OK] $out"
}

# =========================================================================
# 4. 시나리오별 성공률 비교 막대그래프 PNG (랜덤 vs 고정전용 DQN vs 5종 통합 DQN)
# =========================================================================
function Render-BenchmarkBars {
    $bmp = New-Object System.Drawing.Bitmap 1280, 520
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear((New-Color "#FFFFFF"))

    $tFont = New-Object System.Drawing.Font("Malgun Gothic", 14, [System.Drawing.FontStyle]::Bold)
    $lFont = New-Object System.Drawing.Font("Malgun Gothic", 10.5, [System.Drawing.FontStyle]::Regular)
    $vFont = New-Object System.Drawing.Font("Malgun Gothic", 9.5, [System.Drawing.FontStyle]::Bold)
    $darkBrush = New-Object System.Drawing.SolidBrush (New-Color "#102B24")
    $mutedBrush = New-Object System.Drawing.SolidBrush (New-Color "#465B52")

    $g.DrawString("시나리오별 주차 성공률 비교 (각 40회 공정 평가, ε = 0)", $tFont, $darkBrush, 32, 18)

    # 범례
    $series = @(
        @{ key = "random";       name = "1주차 랜덤 (ε=1.0)"; color = "#94A3B8" },
        @{ key = "fixedOnlyDqn"; name = "고정 자리 전용 DQN"; color = "#0284C7" },
        @{ key = "multiDqn";     name = "5종 통합 DQN (피드백 반영)"; color = "#16A34A" }
    )
    $lx = 34
    foreach ($s in $series) {
        $g.FillRectangle((New-Object System.Drawing.SolidBrush (New-Color $s.color)), $lx, 54, 14, 14)
        $g.DrawString($s.name, $lFont, $mutedBrush, ($lx + 20), 51)
        $lx += 225
    }

    $pl = 64; $pt = 92; $pw = 1170; $ph = 355
    $gridPen = New-Object System.Drawing.Pen (New-Color "#E2E8F0"), 1
    for ($gi = 0; $gi -le 4; $gi++) {
        $gy = $pt + ($ph * $gi / 4.0)
        $g.DrawLine($gridPen, $pl, $gy, ($pl + $pw), $gy)
        $g.DrawString("$(100 - $gi * 25)%", $lFont, $mutedBrush, 16, ($gy - 8))
    }

    $scList = @(
        @{ id = "fixed";         label = "고정 직각 (1주차)" },
        @{ id = "random_slot";   label = "랜덤 빈칸" },
        @{ id = "double_empty";  label = "2칸 빈공간" },
        @{ id = "double_parked"; label = "이중주차 회피" },
        @{ id = "parallel";      label = "평행주차" }
    )

    $groupW = $pw / $scList.Count
    $barW = 46
    $gap = 10

    for ($gi = 0; $gi -lt $scList.Count; $gi++) {
        $sc = $scList[$gi]
        $ev = $history.evaluation.byScenario.($sc.id)
        $gx = $pl + $gi * $groupW + ($groupW - ($barW * 3 + $gap * 2)) / 2.0

        for ($si = 0; $si -lt 3; $si++) {
            $ser = $series[$si]
            $val = [double]$ev.($ser.key).successRate
            $bh = [float](($val / 100.0) * $ph)
            $bx = [float]($gx + $si * ($barW + $gap))
            $by = [float]($pt + $ph - $bh)
            $bBrush = New-Object System.Drawing.SolidBrush (New-Color $ser.color)
            $g.FillRectangle($bBrush, $bx, $by, $barW, [Math]::Max(2, $bh))
            $g.DrawString("$val%", $vFont, $darkBrush, ($bx + 4), ($by - 18))
        }

        $sf = New-Object System.Drawing.StringFormat
        $sf.Alignment = [System.Drawing.StringAlignment]::Center
        $rect = New-Object System.Drawing.RectangleF ([float]($pl + $gi * $groupW)), ([float]($pt + $ph + 12)), ([float]$groupW), 28
        $g.DrawString($sc.label, $lFont, $darkBrush, $rect, $sf)
    }

    $borderPen = New-Object System.Drawing.Pen (New-Color "#D4DDD7"), 1.5
    $g.DrawRectangle($borderPen, 1, 1, 1277, 517)

    $out = Join-Path $modelsDir "img_benchmark_bars.png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Output "[OK] $out"
}

Render-LearningCurves
Render-Progression
Render-Scenarios
Render-BenchmarkBars
