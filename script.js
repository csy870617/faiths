// script.js - v188 (순서 옮기기·숨기기를 더 정확하게)

// 1. 전역 변수 및 함수 선언 (ReferenceError 방지)
let player;
let isPlayerReady = false;
let pendingPlay = null;
let wakeLock = null;
let currentCategory = null;
let lastVideoUrl = null;
// 유튜브 재생목록을 불러온 직후, 목록 정보가 준비되면 셔플을 켜고 임의의 곡부터
// 재생하기 위한 1회성 플래그(항상 첫 곡만 나오지 않도록).
let pendingPlaylistShuffle = false;
// 재생할 수 없는 영상(비공개/삭제/임베드 차단 등)이 연속으로 나올 때 무한 반복을
// 막기 위한 카운터. 정상 재생(PLAYING)되면 0으로 초기화된다.
let playbackErrorCount = 0;
// 모달을 중첩해서 열 수 있으므로(예: 플레이어 위에 쿠키 가이드) 단일 변수 대신
// 스택으로 관리한다. 뒤로가기/배경탭은 항상 "맨 위 모달"만 닫는다.
let modalStack = [];
// 닫기 버튼이 history 균형을 맞추려 호출하는 history.back()의 popstate가
// 그 아래 모달까지 닫아버리지 않도록 1회 무시하기 위한 플래그.
let suppressPopstateClose = false;

// localStorage에 손상된 JSON이 있어도 앱이 멈추지 않도록 안전하게 파싱
function safeParseJSON(value, fallback) {
    if (value === null || value === undefined) return fallback;
    try {
        const parsed = JSON.parse(value);
        return parsed === null ? fallback : parsed;
    } catch (e) {
        return fallback;
    }
}

// 인앱 브라우저 탈출
(function() {
    const userAgent = navigator.userAgent.toLowerCase();
    const targetUrl = location.href;
    if (userAgent.match(/kakaotalk|line|instagram|facebook/i)) {
        if (userAgent.match(/android/i)) {
            location.href = 'intent://' + targetUrl.replace(/https?:\/\//i, '') + '#Intent;scheme=https;package=com.android.chrome;end';
        } else if (userAgent.match(/iphone|ipad|ipod/i)) {
            console.log('아이폰 인앱 브라우저 감지');
        }
    }
})();

// WakeLock 함수 (전역)
const requestWakeLock = async () => {
    try {
        if (!('wakeLock' in navigator)) return;
        if (wakeLock) return; // 이미 활성 상태면 중복 요청하지 않음(센티넬 누수 방지)
        wakeLock = await navigator.wakeLock.request('screen');
        // 브라우저가 탭 전환 등으로 자동 해제하면 참조를 비워 재요청이 가능하도록 함
        wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (e) {}
};
const releaseWakeLock = async () => { try { if (wakeLock) { await wakeLock.release(); wakeLock = null; } } catch (e) {} };

// 유튜브 API 콜백
window.onYouTubeIframeAPIReady = function() {
    const origin = window.location.origin;
    if (player) return;
    
    const container = document.getElementById('youtube-player');
    if (!container) return;

    player = new YT.Player('youtube-player', {
        height: '100%',
        width: '100%',
        host: 'https://www.youtube.com',
        playerVars: { 
            'playsinline': 1, 
            'rel': 0, 
            'modestbranding': 1, 
            'controls': 1, 
            'origin': origin, 
            'widget_referrer': window.location.href, 
            'enablejsapi': 1, 
            'autoplay': 0, 
            'disablekb': 1 
        },
        events: { 'onReady': onPlayerReady, 'onStateChange': onPlayerStateChange, 'onError': onPlayerError }
    });
};

function onPlayerReady(event) {
    isPlayerReady = true;
    const iframe = document.getElementById('youtube-player');
    if (iframe) {
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share');
    }
    if (pendingPlay) { 
        playRandomVideo(pendingPlay.category, pendingPlay.title); 
        pendingPlay = null; 
    }
}

function onPlayerStateChange(event) {
    const playPauseBtn = document.getElementById('playbar-play');
    if (playPauseBtn) {
        if (event.data == YT.PlayerState.PLAYING) { playPauseBtn.innerText = "⏸"; } else { playPauseBtn.innerText = "▶"; }
    }
    // 정상 재생이 시작되면 연속 오류 카운터를 초기화하고, 하단 재생바의
    // 곡 제목과 썸네일을 현재 영상 기준으로 갱신한다.
    if (event.data == YT.PlayerState.PLAYING) {
        playbackErrorCount = 0;
        try {
            const d = (typeof player.getVideoData === 'function') ? player.getVideoData() : null;
            if (d) {
                const t = document.getElementById('playbar-title');
                if (t && d.title) t.innerText = d.title;
                const th = document.getElementById('playbar-thumb');
                if (th && d.video_id) {
                    th.onerror = () => { th.style.visibility = 'hidden'; };
                    th.style.visibility = 'visible';
                    th.src = 'https://img.youtube.com/vi/' + d.video_id + '/mqdefault.jpg';
                }
            }
        } catch (e) {}
    }
    // 재생목록을 막 불러온 경우: 목록 정보가 준비되면 셔플을 켜고 임의의 곡부터 재생한다.
    if (pendingPlaylistShuffle && player && typeof player.getPlaylist === 'function') {
        const pl = player.getPlaylist();
        if (pl && pl.length) {
            pendingPlaylistShuffle = false;
            try { player.setShuffle(true); } catch (e) {}
            try { player.playVideoAt(Math.floor(Math.random() * pl.length)); } catch (e) {}
        }
    }
}

// 재생 오류(비공개/삭제/임베드 차단 등, 코드 2·5·100·101·150) 발생 시
// 자동으로 다른 곡으로 넘어간다. 재생목록이면 목록 안에서 다른 임의의 곡으로,
// 개별 영상(기존 배열)이면 같은 주제에서 다른 곡을 다시 고른다.
function onPlayerError(event) {
    if (!player) return;
    playbackErrorCount++;
    // 목록 전체가 재생 불가일 때 무한 반복을 막는다.
    if (playbackErrorCount > 10) { playbackErrorCount = 0; return; }

    const pl = (typeof player.getPlaylist === 'function') ? player.getPlaylist() : null;
    if (pl && pl.length > 1) {
        // 현재 곡을 가급적 제외하고 다른 임의의 곡으로 이동
        const cur = (typeof player.getPlaylistIndex === 'function') ? player.getPlaylistIndex() : -1;
        let idx = Math.floor(Math.random() * pl.length);
        let guard = 0;
        while (idx === cur && guard++ < 5) idx = Math.floor(Math.random() * pl.length);
        try { player.playVideoAt(idx); } catch (e) {}
    } else if (currentCategory) {
        // 재생목록이 아니거나 곡이 하나뿐이면 같은 주제에서 다시 고른다.
        playRandomVideo(currentCategory, null);
    }
}

function getYouTubeIdInfo(url) {
    if (!url) return null;
    const listMatch = url.match(/[?&]list=([^#&?]+)/);
    if (listMatch) return { type: 'playlist', id: listMatch[1] };
    const videoMatch = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|shorts\/|live\/|v\/|watch\?.*v=))([^#&?\/]+)/);
    if (videoMatch && videoMatch[1]) return { type: 'video', id: videoMatch[1] };
    return null;
}

// 아직 시작되지 않은 재생 예약을 취소한다. (플레이어를 닫은 뒤에 뒤늦게 음악이 나오지 않도록)
function cancelPendingPlay() {
    pendingPlay = null;
    pendingPlaylistShuffle = false;
}

// 재생 함수
window.playRandomVideo = (category, title) => {
    const ccmMenuView = document.getElementById('ccm-menu-view');
    const ccmPlayerView = document.getElementById('ccm-player-view');
    const playerTitle = document.getElementById('player-title');

    if (!player && window.YT && window.YT.Player) {
        window.onYouTubeIframeAPIReady();
    }

    if (typeof CCM_PLAYLIST === 'undefined' || !CCM_PLAYLIST[category]) {
        alert("재생 목록이 없습니다."); return;
    }
    const entry = CCM_PLAYLIST[category];

    // 플레이어 화면으로 전환하는 공통 처리
    const showPlayer = () => {
        if (playerTitle && title) playerTitle.innerText = title;
        // 하단 재생바: 부제(주제명)와 임시 제목을 갱신한다.
        // (실제 곡 제목은 재생이 시작되면 onPlayerStateChange에서 덮어쓴다)
        if (title) {
            const pbTitle = document.getElementById('playbar-title');
            const pbSub = document.getElementById('playbar-sub');
            if (pbTitle) pbTitle.innerText = title;
            if (pbSub) pbSub.innerText = title;
        }
        if (ccmMenuView) ccmMenuView.style.display = 'none';
        if (ccmPlayerView) ccmPlayerView.style.display = 'block';
        requestWakeLock();
    };

    // (신규) 주제 값이 유튜브 재생목록 링크 1개인 경우 → 목록 안에서 랜덤 재생
    if (typeof entry === 'string') {
        const idInfo = getYouTubeIdInfo(entry);
        // URL 파싱에 실패(재생목록이 아님)하면 화면 전환 없이 바로 중단
        if (!idInfo || idInfo.type !== 'playlist') { alert("재생 목록이 없습니다."); return; }
        showPlayer();
        if (player && isPlayerReady) {
            pendingPlaylistShuffle = true;
            player.loadPlaylist({ list: idInfo.id, listType: 'playlist' });
        } else {
            console.log("Player not ready. Queuing...");
            pendingPlay = { category: category, title: title };
        }
        return;
    }

    // (기존) 주제 값이 개별 영상 URL 배열인 경우 → 배열에서 랜덤 1곡 (동작 동일)
    if (Array.isArray(entry)) {
        let availableList = entry.filter(url => url !== lastVideoUrl);
        if (availableList.length === 0) availableList = entry;
        const randomUrl = availableList[Math.floor(Math.random() * availableList.length)];
        const idInfo = getYouTubeIdInfo(randomUrl);
        if (!idInfo) { alert("재생 목록이 없습니다."); return; }
        lastVideoUrl = randomUrl;
        showPlayer();
        if (player && isPlayerReady) {
            if (idInfo.type === 'playlist') { pendingPlaylistShuffle = true; player.loadPlaylist({ list: idInfo.id, listType: 'playlist' }); }
            else { player.loadVideoById(idInfo.id); }
        } else {
            console.log("Player not ready. Queuing...");
            pendingPlay = { category: category, title: title };
        }
        return;
    }

    alert("재생 목록이 없습니다.");
};

// DOM 로드 후 실행
document.addEventListener('DOMContentLoaded', () => {
    
    if (window.YT && window.YT.Player && !player) {
        window.onYouTubeIframeAPIReady();
    }

    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').catch((err) => {
            console.log('서비스워커 등록 실패:', err);
        });
        // 새 서비스워커 활성화 시 1회만 새로고침 (중복/무한 리로드 방지)
        // 첫 방문(기존 서비스워커 없음)에는 clients.claim()으로도 controllerchange가
        // 발생하므로, 이미 제어 중인 서비스워커가 있었던 "업데이트" 때만 새로고침한다.
        const hadController = !!navigator.serviceWorker.controller;
        let isRefreshing = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!hadController || isRefreshing) return;
            isRefreshing = true;
            window.location.reload();
        });
    }

    const loadingScreen = document.getElementById('loading-screen');
    if (loadingScreen) {
        setTimeout(() => {
            loadingScreen.style.opacity = '0';
            setTimeout(() => { loadingScreen.style.display = 'none'; }, 400);
        }, 400); 
    }

    try { if (!Kakao.isInitialized()) Kakao.init('b5c055c0651a6fce6f463abd18a9bdc7'); } catch (e) {}

    // 앱 내 브라우저 로직
    const internalBrowser = document.getElementById('internal-browser');
    const browserContentArea = document.getElementById('browser-content-area');
    const browserUrlText = document.getElementById('browser-url-text'); 
    const browserHeader = document.getElementById('browser-header-bar');
    const floatingCloseBtn = document.getElementById('floating-close-btn-right');
    
    // 네비게이션 버튼
    const navBack = document.getElementById('nav-back');
    const navForward = document.getElementById('nav-forward');
    const navReload = document.getElementById('nav-reload');
    const navHome = document.getElementById('nav-home');

    // 내부 브라우저를 연 직후의 history 길이. 앱(iframe) 내부 이동으로 쌓인 history를
    // 닫을 때 한 번에 정리하기 위해 사용한다.
    let browserHistoryStart = null;
    // 앱을 열기 직전(홈) history 항목의 키. 앱 안에서 뒤로 갔던 만큼 history 길이로는
    // 현재 위치를 알 수 없어, 지원되는 브라우저에서는 이 키로 정확히 홈으로 돌아간다.
    let homeEntryKey = null;

    // allow: iframe에 줄 권한(예: 'microphone'). 카드의 data-allow 값으로 전달된다.
    function openInternalBrowser(url, mode = 'default', allow = null) {
        if (!internalBrowser || !browserContentArea) { window.open(url, '_blank'); return; }
        
        if (mode === 'bible') {
            if(browserHeader) browserHeader.style.display = 'flex';
            if(floatingCloseBtn) floatingCloseBtn.style.display = 'none';
            if(browserUrlText) browserUrlText.innerText = url;
        } else {
            if(browserHeader) browserHeader.style.display = 'none';
            if(floatingCloseBtn) {
                floatingCloseBtn.style.display = 'flex';
                applyCloseBtnPosition(safeParseJSON(sessionStorage.getItem('closeBtnPos'), null));
            }
        }

        browserContentArea.innerHTML = '';
        const loadingBox = document.createElement('div');
        loadingBox.className = 'loading-icon-box';
        const loadingImg = document.createElement('img');
        loadingImg.src = 'icon/0.png';
        loadingImg.className = 'loading-icon';
        loadingBox.appendChild(loadingImg);
        browserContentArea.appendChild(loadingBox);

        const newIframe = document.createElement('iframe');
        newIframe.id = 'browser-frame';
        // 다른 사이트 iframe은 기본적으로 마이크 등이 차단되므로, 필요한 앱만
        // 권한을 허용한다. (src보다 먼저 지정해야 첫 로드부터 적용됨)
        if (allow) newIframe.setAttribute('allow', allow);
        newIframe.src = url;
        newIframe.frameBorder = '0';
        newIframe.style.width = '100%';
        newIframe.style.height = '100%';
        newIframe.style.background = '#fff';
        newIframe.style.opacity = '0'; 
        newIframe.style.transition = 'opacity 0.3s ease';

        newIframe.onload = function() {
            if (browserContentArea.contains(loadingBox)) { loadingBox.remove(); }
            newIframe.style.opacity = '1';
        };
        browserContentArea.appendChild(newIframe);
        internalBrowser.classList.add('show');
        homeEntryKey = (window.navigation && navigation.currentEntry) ? navigation.currentEntry.key : null;
        history.pushState({ browserOpen: true }, null, "");
        // pushState 직후의 history 길이 기록. 이후 iframe 내부 이동마다 길이가 늘어난다.
        browserHistoryStart = history.length;
    }

    function closeInternalBrowser() {
        if (internalBrowser && internalBrowser.classList.contains('show')) {
            internalBrowser.classList.remove('show');
            // 그 사이 다른 앱을 바로 열었다면 새로 연 화면을 지우지 않는다
            setTimeout(() => { if(browserContentArea && !internalBrowser.classList.contains('show')) browserContentArea.innerHTML = ''; }, 300);
            // 앱(iframe) 내부에서 이동하며 쌓인 history 항목 + browserOpen 항목까지
            // 한 번에 되돌려, 홈으로 돌아온 뒤 뒤로가기를 여러 번 눌러야 하는 문제를 막는다.
            // 이때 발생하는 popstate는 여기서 이미 처리했으므로, 아래 모달(최소화 플레이어 등)이
            // 잘못 닫히거나 추적에서 빠지지 않도록 1회 무시한다.
            if (homeEntryKey && history.state && history.state.browserOpen) {
                suppressPopstateClose = true;
                const nav = navigation.traverseTo(homeEntryKey);
                nav.committed.catch(() => {});
                nav.finished.catch(() => {});
                homeEntryKey = null;
                browserHistoryStart = null;
            } else if (browserHistoryStart !== null) {
                const steps = (history.length - browserHistoryStart) + 1;
                browserHistoryStart = null;
                if (steps > 0) { suppressPopstateClose = true; history.go(-steps); }
            } else if (history.state && history.state.browserOpen) {
                suppressPopstateClose = true;
                history.back();
            }
        }
    }

    // 네비게이션 버튼 이벤트
    if (navBack) {
        navBack.onclick = () => {
            const iframe = document.getElementById('browser-frame');
            if(iframe && iframe.contentWindow) {
                try { iframe.contentWindow.history.back(); } catch(e) { console.log('Cross-origin restriction'); }
            }
        };
    }
    if (navForward) {
        navForward.onclick = () => {
            const iframe = document.getElementById('browser-frame');
            if(iframe && iframe.contentWindow) {
                try { iframe.contentWindow.history.forward(); } catch(e) { console.log('Cross-origin restriction'); }
            }
        };
    }
    if (navReload) {
        navReload.onclick = () => {
            const iframe = document.getElementById('browser-frame');
            if(iframe) { iframe.src = iframe.src; }
        };
    }
    if (navHome) {
        navHome.onclick = () => { closeInternalBrowser(); };
    }
    
    // 닫기 버튼: 짧게 탭하면 닫고, 끌면 위치 이동(위치는 저장하여 다음에 복원)
    const clampCloseBtn = (left, top) => {
        if (!floatingCloseBtn) return { left: left, top: top };
        // 브라우저가 열리기 직전(숨김 상태)에는 크기가 0으로 읽히므로 기본 크기(36px)로 계산
        const bw = floatingCloseBtn.offsetWidth || 36, bh = floatingCloseBtn.offsetHeight || 36;
        // 최소화 재생바가 떠 있으면 버튼이 그 뒤에 가려지지 않도록 재생바 위까지만 허용
        const playbar = document.body.classList.contains('ccm-mini') ? document.getElementById('playbar') : null;
        const reserved = playbar ? playbar.offsetHeight : 0;
        const maxLeft = Math.max(0, window.innerWidth - bw);
        const maxTop = Math.max(0, window.innerHeight - reserved - bh);
        return { left: Math.min(Math.max(0, left), maxLeft), top: Math.min(Math.max(0, top), maxTop) };
    };
    const applyCloseBtnPosition = (pos) => {
        if (!floatingCloseBtn) return;
        if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') {
            const c = clampCloseBtn(pos.left, pos.top);
            floatingCloseBtn.classList.add('dragged');
            floatingCloseBtn.style.left = c.left + 'px';
            floatingCloseBtn.style.top = c.top + 'px';
            floatingCloseBtn.style.bottom = 'auto';
            floatingCloseBtn.style.right = 'auto';
        } else {
            // 저장된 위치가 없으면 기본값(하단 중앙)으로 되돌린다(인라인 스타일 제거)
            floatingCloseBtn.classList.remove('dragged');
            floatingCloseBtn.style.left = '';
            floatingCloseBtn.style.top = '';
            floatingCloseBtn.style.bottom = '';
            floatingCloseBtn.style.right = '';
        }
    };

    if (floatingCloseBtn) {
        let cbDragging = false, cbMoved = 0, cbShiftX = 0, cbShiftY = 0, cbStart = { x: 0, y: 0 };
        let cbLastTouchTime = 0;   // 터치 직후 합성되는 마우스 이벤트를 무시하기 위한 시각
        let cbLastTapTime = 0;     // 더블탭 판정용 직전 탭 시각
        let cbCloseTimer = null;   // 옮겨진 상태에서 단일 탭 닫기를 지연시키는 타이머

        const cbStartDrag = (e) => {
            if (e.touches) { cbLastTouchTime = Date.now(); }
            else if (Date.now() - cbLastTouchTime < 600) { return; } // 합성 마우스 이벤트 무시
            cbDragging = true; cbMoved = 0;
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            cbStart = { x: cx, y: cy };
            const rect = floatingCloseBtn.getBoundingClientRect();
            cbShiftX = cx - rect.left; cbShiftY = cy - rect.top;
            floatingCloseBtn.style.transition = 'none';
            // 드래그 중 iframe이 마우스 이벤트를 가로채지 않도록 일시 비활성화
            const fr = document.getElementById('browser-frame');
            if (fr) fr.style.pointerEvents = 'none';
        };
        const cbOnDrag = (e) => {
            if (!cbDragging) return;
            const cx = e.touches ? e.touches[0].clientX : e.clientX;
            const cy = e.touches ? e.touches[0].clientY : e.clientY;
            cbMoved = Math.max(cbMoved, Math.hypot(cx - cbStart.x, cy - cbStart.y));
            if (cbMoved > 3 && e.cancelable) e.preventDefault();
            const c = clampCloseBtn(cx - cbShiftX, cy - cbShiftY);
            floatingCloseBtn.classList.add('dragged');
            floatingCloseBtn.style.left = c.left + 'px';
            floatingCloseBtn.style.top = c.top + 'px';
            floatingCloseBtn.style.bottom = 'auto';
            floatingCloseBtn.style.right = 'auto';
        };
        const cbEndDrag = () => {
            if (!cbDragging) return;
            cbDragging = false;
            floatingCloseBtn.style.transition = '';
            const fr = document.getElementById('browser-frame');
            if (fr) fr.style.pointerEvents = '';

            if (cbMoved >= 6) { // 드래그 → 위치 저장
                const rect = floatingCloseBtn.getBoundingClientRect();
                // 세션 저장소를 사용해, 같은 실행 중에는 위치를 유지하되 앱을 껐다 켜면 초기화되게 한다
                sessionStorage.setItem('closeBtnPos', JSON.stringify({ left: rect.left, top: rect.top }));
                return;
            }

            // 거의 안 움직임 = 탭
            // 기본 위치에서는 즉시 닫고, 옮겨진 상태에서는 더블탭=초기화 / 단일탭=닫기로 구분
            if (!floatingCloseBtn.classList.contains('dragged')) {
                closeInternalBrowser();
                return;
            }
            const now = Date.now();
            if (now - cbLastTapTime < 300) {
                // 더블탭 → 기본(하단 중앙) 위치로 초기화
                if (cbCloseTimer) { clearTimeout(cbCloseTimer); cbCloseTimer = null; }
                cbLastTapTime = 0;
                sessionStorage.removeItem('closeBtnPos');
                applyCloseBtnPosition(null);
            } else {
                // 단일 탭: 더블탭이 이어질 수 있으니 잠깐 기다렸다 닫는다
                cbLastTapTime = now;
                cbCloseTimer = setTimeout(() => { cbCloseTimer = null; cbLastTapTime = 0; closeInternalBrowser(); }, 300);
            }
        };

        floatingCloseBtn.addEventListener('mousedown', cbStartDrag);
        floatingCloseBtn.addEventListener('touchstart', cbStartDrag, { passive: false });
        document.addEventListener('mousemove', cbOnDrag);
        document.addEventListener('touchmove', cbOnDrag, { passive: false });
        document.addEventListener('mouseup', cbEndDrag);
        document.addEventListener('touchend', cbEndDrag);
        // 전화·알림 등으로 터치가 끊기면 touchend가 오지 않는다. 닫지는 않고 드래그만 끝내
        // 앱 화면이 터치되지 않는 상태로 남는 것을 막는다.
        document.addEventListener('touchcancel', () => {
            if (!cbDragging) return;
            cbDragging = false;
            floatingCloseBtn.style.transition = '';
            const fr = document.getElementById('browser-frame');
            if (fr) fr.style.pointerEvents = '';
        });

        // 화면 회전/창 크기 변경으로 옮겨둔 닫기 버튼이 화면 밖에 갇히지 않도록
        // 뷰포트가 바뀔 때 저장된 위치를 다시 화면 안으로 클램프한다.
        window.addEventListener('resize', () => {
            if (cbDragging) return;
            if (!floatingCloseBtn.classList.contains('dragged')) return;
            const pos = safeParseJSON(sessionStorage.getItem('closeBtnPos'), null);
            if (pos) applyCloseBtnPosition(pos);
        });
    }

    const listContainer = document.getElementById('main-list');
    let isDragging = false;
    let onCardDragStart = null; // 끌기가 시작되면 길게 누르기 메뉴를 닫는다(아래에서 지정)

    // 저장된 순서(로컬 또는 클라우드 동기화)를 리스트에 적용한다.
    // 저장 순서에 없던(나중에 새로 추가된) 카드는 맨 위로 튀지 않도록
    // 원래 위치의 다음 카드 앞으로 되돌린다.
    const applyMenuOrder = (order) => {
        if (!listContainer || !Array.isArray(order)) return;
        const currentCards = Array.from(listContainer.children);
        const cardMap = {};
        currentCards.forEach(card => cardMap[card.id] = card);
        // 1) 저장된 순서대로 재배치
        order.forEach(id => { if (cardMap[id]) listContainer.appendChild(cardMap[id]); });
        // 2) 저장 순서에 없던 카드 보정
        const known = new Set(order);
        currentCards.forEach((card, i) => {
            if (known.has(card.id)) return;
            let ref = null;
            for (let j = i + 1; j < currentCards.length; j++) {
                if (currentCards[j].parentNode === listContainer) { ref = currentCards[j]; break; }
            }
            listContainer.insertBefore(card, ref);
        });
    };

    const savedOrder = safeParseJSON(localStorage.getItem('menuOrder'), null);
    applyMenuOrder(savedOrder);

    // Sortable CDN 로드 실패 시에도 나머지 기능은 정상 동작하도록 가드
    const DRAG_DELAY_MS = 200;
    let cardSortable = null;
    let cardGrabbed = false; // 카드를 잡은 상태(이때부터 화면 스크롤이 끌기를 가로채지 못하게 한다)
    if (listContainer && typeof Sortable !== 'undefined') {
        listContainer.addEventListener('touchmove', (e) => { if (cardGrabbed && e.cancelable) e.preventDefault(); }, { passive: false });
        cardSortable = new Sortable(listContainer, {
            animation: 180, easing: 'cubic-bezier(0.2, 0, 0, 1)', delay: DRAG_DELAY_MS, delayOnTouchOnly: true, touchStartThreshold: 8,
            draggable: '.list-card',
            // 화면 위아래 끝으로 끌면 목록이 부드럽게 따라 움직인다
            scrollSensitivity: 60, scrollSpeed: 8,
            ghostClass: 'sortable-ghost', dragClass: 'sortable-drag',
            // 아이콘(grid) 모드의 2D 배치 + 모바일 터치에서도 재정렬이 안정적으로
            // 동작하도록 포인터 기반 폴백 드래그를 사용한다. (리스트 모드 동작은 동일)
            forceFallback: true, fallbackClass: 'sortable-fallback', fallbackTolerance: 8,
            onChoose: function() { cardGrabbed = true; },
            onUnchoose: function() { cardGrabbed = false; },
            onStart: function() { isDragging = true; document.body.classList.add('card-dragging'); if (onCardDragStart) onCardDragStart(); },
            onEnd: function (evt) {
                setTimeout(() => { isDragging = false; }, 100);
                cardGrabbed = false;
                document.body.classList.remove('card-dragging');
                const order = [];
                const cards = listContainer.querySelectorAll('.list-card');
                cards.forEach(card => order.push(card.id));
                localStorage.setItem('menuOrder', JSON.stringify(order));
                if (window.scheduleSettingsSync) window.scheduleSettingsSync();
            }
        });
    }

    const viewListBtn = document.getElementById('view-list');
    const viewGridBtn = document.getElementById('view-grid');
    const shareTitle = document.querySelector('#card-share .text-box h3');

    const setViewMode = (mode) => {
        // 요소 하나라도 없으면 여기서 조용히 멈춘다. 이 가드가 없으면 예외가 던져져
        // DOMContentLoaded 콜백의 나머지 초기화(모달, 구글 로그인, 동기화 등)가 전부 실행되지 않는다.
        if (!listContainer || !viewGridBtn || !viewListBtn) return;
        if (mode === 'grid') {
            listContainer.classList.add('grid-view');
            viewGridBtn.classList.add('active'); viewListBtn.classList.remove('active');
            if(shareTitle) shareTitle.innerText = '친구 초대';
        } else {
            listContainer.classList.remove('grid-view');
            viewListBtn.classList.add('active'); viewGridBtn.classList.remove('active');
            if(shareTitle) shareTitle.innerText = '함께 성장할 친구 초대';
        }
        localStorage.setItem('viewMode', mode);
        if (window.scheduleSettingsSync) window.scheduleSettingsSync();
    };
    const savedViewMode = localStorage.getItem('viewMode') || 'list';
    setViewMode(savedViewMode);
    
    if (viewListBtn) viewListBtn.onclick = () => setViewMode('list');
    if (viewGridBtn) viewGridBtn.onclick = () => setViewMode('grid');

    const modalOverlay = document.getElementById('modal-overlay');
    const draggablePlayer = document.getElementById('draggable-player'); 
    const bibleModal = document.getElementById('bible-modal');
    const closeBibleModalBtn = document.getElementById('close-bible-modal');
    const iosModal = document.getElementById('ios-modal');
    const settingsModal = document.getElementById('settings-modal');
    const ccmMenuView = document.getElementById('ccm-menu-view');
    const ccmPlayerView = document.getElementById('ccm-player-view');
    const backToMenuBtn = document.getElementById('back-to-menu-btn');
    const shufflePlayBtn = document.getElementById('shuffle-play-btn');
    const floatModeBtn = document.getElementById('float-mode-btn'); // 최소화 버튼
    const playbarExpandBtn = document.getElementById('playbar-expand');
    const playbarPlayBtn = document.getElementById('playbar-play');
    const playbarCloseBtn = document.getElementById('playbar-close');
    const playbarTitle = document.getElementById('playbar-title');
    
    const ccmBtn = document.getElementById('ccm-btn');
    const closeModalBtn = document.getElementById('close-modal');
    const closeIosModalBtn = document.getElementById('close-ios-modal');
    const closeSettingsBtn = document.getElementById('close-settings-modal');
    const moodBtns = document.querySelectorAll('.mood-btn');
    const bibleLinkBtns = document.querySelectorAll('.bible-link-btn');

    const videoSettingsBtn = document.getElementById('video-settings-btn'); 
    const cookieGuideModal = document.getElementById('cookie-guide-modal');
    const closeCookieGuideBtn = document.getElementById('close-cookie-guide-btn');
    const settingsCookieGuideBtn = document.getElementById('settings-cookie-guide-btn');

    const pcDownloadCard = document.getElementById('pc-download-card');
    if (pcDownloadCard) {
        pcDownloadCard.onclick = async () => {
            const url = 'https://csy870617.github.io/faiths/';
            try {
                await navigator.clipboard.writeText(url);
                alert('PC 버전 주소가 복사되었습니다!\n\n' + url + '\n\nPC 브라우저 주소창에 붙여넣기 하세요.');
            } catch (err) {
                prompt('아래 주소를 복사해서 PC에서 접속하세요:', url);
            }
        };
    }

    moodBtns.forEach(btn => {
        btn.onclick = () => {
            const key = btn.getAttribute('data-key');
            const titleSpan = btn.querySelector('span:last-child');
            const title = titleSpan ? titleSpan.innerText : '';
            currentCategory = key;
            lastVideoUrl = null; 
            playRandomVideo(key, title); 
        };
    });

    // 성경 링크 클릭 시 외부 브라우저(새 창)로 열기
    bibleLinkBtns.forEach(btn => {
        btn.onclick = (e) => {
            e.preventDefault(); 
            const link = btn.getAttribute('data-link');
            if(link) {
                handleCloseBtnClick(bibleModal); // 모달 닫기 + history 항목 정리
                window.open(link, '_blank'); // 외부 브라우저 호출
            }
        };
    });

    if (shufflePlayBtn) {
        shufflePlayBtn.onclick = () => {
            if (!currentCategory) return;
            // 현재 주제가 재생목록이고 이미 로드돼 있으면, 재로딩 없이 목록 안에서
            // 곧바로 다른 랜덤 곡으로 이동한다(반응이 빠르고 화면 깜빡임이 없다).
            const entry = (typeof CCM_PLAYLIST !== 'undefined') ? CCM_PLAYLIST[currentCategory] : null;
            const info = (typeof entry === 'string') ? getYouTubeIdInfo(entry) : null;
            if (info && info.type === 'playlist' && player && typeof player.getPlaylist === 'function') {
                const pl = player.getPlaylist();
                if (pl && pl.length) {
                    try { player.setShuffle(true); } catch (e) {}
                    try { player.playVideoAt(Math.floor(Math.random() * pl.length)); } catch (e) {}
                    return;
                }
            }
            playRandomVideo(currentCategory, null);
        };
    }

    if (backToMenuBtn) {
        backToMenuBtn.onclick = () => {
            cancelPendingPlay();
            if(player && typeof player.stopVideo === 'function') player.stopVideo();
            if(ccmPlayerView) ccmPlayerView.style.display = 'none';
            if(ccmMenuView) ccmMenuView.style.display = 'block';
            releaseWakeLock(); 
        };
    }

    if (floatModeBtn) {
        floatModeBtn.onclick = () => {
            modalOverlay.classList.add('mini-mode');
            document.body.classList.add('ccm-mini'); // 앱 화면·닫기 버튼을 재생바 위로 올림(style.css)
        };
    }

    // 유튜브에서 보기: 현재 주제의 재생목록을 유튜브에서 바로 연다.
    // 현재 재생 중인 곡을 알 수 있으면 그 곡부터 재생목록으로 이어서 열고,
    // 아니면 재생목록 페이지를 연다.
    const youtubeOpenBtn = document.getElementById('youtube-open-btn');
    if (youtubeOpenBtn) {
        youtubeOpenBtn.onclick = () => {
            if (!currentCategory || typeof CCM_PLAYLIST === 'undefined') return;
            const entry = CCM_PLAYLIST[currentCategory];
            const info = (typeof entry === 'string') ? getYouTubeIdInfo(entry) : null;
            let url = null;

            // 현재 재생 중인 영상 ID(가능하면)로 그 지점부터 이어보게 한다.
            let videoId = null;
            try {
                if (player && typeof player.getVideoData === 'function') {
                    const d = player.getVideoData();
                    if (d && d.video_id) videoId = d.video_id;
                }
            } catch (e) {}

            if (info && info.type === 'playlist') {
                url = videoId
                    ? 'https://www.youtube.com/watch?v=' + videoId + '&list=' + info.id
                    : 'https://www.youtube.com/playlist?list=' + info.id;
            } else if (videoId) {
                url = 'https://www.youtube.com/watch?v=' + videoId;
            }

            if (!url) return;
            // 앱 내 플레이어는 멈춰 소리가 겹치지 않게 한다.
            try { if (player && typeof player.pauseVideo === 'function') player.pauseVideo(); } catch (e) {}
            window.open(url, '_blank');
        };
    }

    const openModal = (modal) => {
        if (!modal) return;
        // 이미 열린 모달을 다시 열어도 history 항목이 중복으로 쌓여
        // 뒤로가기 횟수가 어긋나지 않도록, 새로 열릴 때만 push한다.
        const isNew = !modalStack.includes(modal);
        if (isNew) modalStack.push(modal);
        modal.style.display = 'flex';
        requestAnimationFrame(() => modal.classList.add('show'));
        if (isNew) history.pushState({ modalOpen: true }, null, "");
    };

    const closeModal = (modal) => {
        if (!modal) return;
        modal.classList.remove('mini-mode');
        if (modal === moveBar) setMoveMode(false);
        if (modal === cardMenu && menuCard) menuCard.classList.remove('menu-target');

        if (modal === modalOverlay) {
            document.body.classList.remove('ccm-mini');
            cancelPendingPlay();
            if(player && typeof player.stopVideo === 'function') { player.stopVideo(); }
            releaseWakeLock(); 
            setTimeout(() => { if (modalStack.includes(modal)) return; if(ccmPlayerView) ccmPlayerView.style.display = 'none'; if(ccmMenuView) ccmMenuView.style.display = 'block'; }, 300);
        }
        if (modal.id === 'internal-browser') { closeInternalBrowser(); return; }

        // popstate에서 같은 모달이 중복으로 닫히지 않도록 스택에서 제거
        modalStack = modalStack.filter(m => m !== modal);
        modal.classList.remove('show');
        // 닫히는 중에 바로 다시 열었다면 숨기지 않는다
        setTimeout(() => { if (!modalStack.includes(modal)) modal.style.display = 'none'; }, 300);
    };

    const handleCloseBtnClick = (modal) => {
        closeModal(modal);
        // openModal이 쌓은 history 항목 1개를 되돌린다. 이때 발생하는 popstate는
        // 이미 닫기를 처리했으므로 아래 핸들러에서 1회 무시한다.
        // 앱이 열려 있으면(browserOpen) 맨 위 항목은 앱의 것이므로 되돌리지 않는다.
        // 되돌리면 재생바만 닫았는데 앱까지 닫힌다. 남은 항목은 dropStaleModalEntry가 정리한다.
        if (history.state && history.state.modalOpen) {
            suppressPopstateClose = true;
            history.back();
        }
    };

    // 이미 닫힌 모달의 history 항목에 머물러 있으면 한 칸 더 되돌린다(뒤로가기가 헛도는 것 방지)
    const dropStaleModalEntry = () => {
        if (modalStack.length === 0 && history.state && history.state.modalOpen) {
            suppressPopstateClose = true;
            history.back();
        }
    };

    window.addEventListener('popstate', () => {
        // 앱이 열려 있고 그 앱의 history 항목을 벗어났을 때만 앱을 닫는다.
        // (앱 위에 펼친 플레이어를 닫는 경우에는 아직 browserOpen 항목에 있다)
        // 앱 안에서 이동한 만큼은 뒤로가기가 이미 하나씩 거쳐 왔으므로 더 되돌리지 않는다.
        const atBrowserEntry = !!(history.state && history.state.browserOpen);
        if (internalBrowser && internalBrowser.classList.contains('show') && !atBrowserEntry) {
            internalBrowser.classList.remove('show');
            if(browserContentArea) browserContentArea.innerHTML = '';
            browserHistoryStart = null;
            homeEntryKey = null;
            dropStaleModalEntry();
            return;
        }
        // 닫기 버튼이 유발한 history 균형용 popstate는 1회만 무시
        if (suppressPopstateClose) { suppressPopstateClose = false; dropStaleModalEntry(); return; }
        const topModal = modalStack[modalStack.length - 1];
        if (topModal) {
            // 미니 플레이어 상태에서는 뒤로가기로 닫지 않고 추적만 해제
            if (topModal === modalOverlay && modalOverlay.classList.contains('mini-mode')) {
                modalStack = modalStack.filter(m => m !== modalOverlay);
                return;
            }
            closeModal(topModal);
        }
    });

    if (ccmBtn) ccmBtn.onclick = () => openModal(modalOverlay);
    if (closeModalBtn) closeModalBtn.onclick = () => handleCloseBtnClick(modalOverlay);
    if (closeBibleModalBtn) closeBibleModalBtn.onclick = () => handleCloseBtnClick(bibleModal);
    if (bibleModal) bibleModal.onclick = (e) => { if (e.target === bibleModal) handleCloseBtnClick(bibleModal); };
    if (modalOverlay) modalOverlay.onclick = (e) => { if (!modalOverlay.classList.contains('mini-mode') && e.target === modalOverlay) { handleCloseBtnClick(modalOverlay); } };
    if (closeIosModalBtn) closeIosModalBtn.onclick = () => handleCloseBtnClick(iosModal);
    if (iosModal) iosModal.onclick = (e) => { if (e.target === iosModal) handleCloseBtnClick(iosModal); };
    if (closeSettingsBtn) closeSettingsBtn.onclick = () => handleCloseBtnClick(settingsModal);
    if (settingsModal) settingsModal.onclick = (e) => { if (e.target === settingsModal) handleCloseBtnClick(settingsModal); };

    if (videoSettingsBtn) {
        videoSettingsBtn.onclick = (e) => {
            e.stopPropagation(); 
            openModal(cookieGuideModal);
        };
    }

    if (closeCookieGuideBtn) closeCookieGuideBtn.onclick = () => handleCloseBtnClick(cookieGuideModal);
    if (cookieGuideModal) cookieGuideModal.onclick = (e) => { if (e.target === cookieGuideModal) handleCloseBtnClick(cookieGuideModal); };


    // --- 드래그 기능 수정 (PC 지원 최적화) ---
    // 최소화 상태를 풀고 전체 플레이어 화면으로 되돌린다.
    const maximizePlayer = (e) => {
         if (e) {
             if (typeof e.preventDefault === 'function') e.preventDefault();
             if (typeof e.stopPropagation === 'function') e.stopPropagation();
         }
         if (!modalOverlay || !ccmMenuView || !ccmPlayerView) return;
         modalOverlay.classList.remove('mini-mode');
         document.body.classList.remove('ccm-mini');
         ccmMenuView.style.display = 'none';
         ccmPlayerView.style.display = 'block';
         // 최소화 중 뒤로가기로 추적에서 빠졌다면 다시 등록해, 펼친 뒤 뒤로가기로 닫히게 한다.
         if (!modalStack.includes(modalOverlay)) {
             modalStack.push(modalOverlay);
             history.pushState({ modalOpen: true }, null, "");
         }
    };

    // 하단 재생바 조작: 제목(펼치기) / 재생·일시정지 / 닫기
    if (playbarExpandBtn) { playbarExpandBtn.onclick = (e) => { e.stopPropagation(); maximizePlayer(e); }; }
    if (playbarPlayBtn) {
        playbarPlayBtn.onclick = (e) => {
            e.stopPropagation();
            if (player && typeof player.getPlayerState === 'function') {
                const state = player.getPlayerState();
                if (state === YT.PlayerState.PLAYING) player.pauseVideo(); else player.playVideo();
            }
        };
    }
    // 닫기: 아직 history 항목이 남아 있으면(뒤로가기로 최소화를 해제하지 않은 경우) 함께 정리한다.
    if (playbarCloseBtn) {
        playbarCloseBtn.onclick = (e) => {
            e.stopPropagation();
            if (modalStack.includes(modalOverlay)) handleCloseBtnClick(modalOverlay);
            else closeModal(modalOverlay);
        };
    }

    // 하단 재생바 시크바: 진행률 표시 + 탭/드래그로 위치 이동
    const playbarSeek = document.getElementById('playbar-seek');
    const SEEK_ACCENT = ((getComputedStyle(document.documentElement).getPropertyValue('--brand-color') || '#5f27cd').trim()) || '#5f27cd';
    let seekDragging = false;
    const paintSeek = (pct) => {
        if (!playbarSeek) return;
        const p = Math.max(0, Math.min(100, pct));
        playbarSeek.style.background = 'linear-gradient(to right, ' + SEEK_ACCENT + ' 0%, ' + SEEK_ACCENT + ' ' + p + '%, rgba(255,255,255,0.22) ' + p + '%, rgba(255,255,255,0.22) 100%)';
    };
    const updatePlaybarProgress = () => {
        // 최소화(재생바) 상태에서만, 드래그 중이 아닐 때 진행률을 갱신한다.
        if (!playbarSeek || !modalOverlay || !modalOverlay.classList.contains('mini-mode')) return;
        if (seekDragging || !player || typeof player.getDuration !== 'function') return;
        let dur = 0, cur = 0;
        try { dur = player.getDuration() || 0; cur = player.getCurrentTime() || 0; } catch (e) { return; }
        if (dur > 0) {
            const pct = (cur / dur) * 100;
            playbarSeek.value = Math.round(pct * 10); // max=1000
            paintSeek(pct);
        }
    };
    setInterval(updatePlaybarProgress, 500);
    if (playbarSeek) {
        playbarSeek.addEventListener('input', () => { seekDragging = true; paintSeek(playbarSeek.value / 10); });
        const commitSeek = () => {
            let dur = 0;
            try { if (player && typeof player.getDuration === 'function') dur = player.getDuration() || 0; } catch (e) {}
            if (dur > 0) { try { player.seekTo((playbarSeek.value / 1000) * dur, true); } catch (e) {} }
            seekDragging = false;
        };
        playbarSeek.addEventListener('change', commitSeek);
    }

    // 숨기기 UI에서 금지된 카드(친구 초대 등)는 클라우드 동기화나 손상된 저장값에
    // 들어 있어도 숨겨지지 않도록 적용 시점에 한 번 더 거른다.
    const UNHIDEABLE_CARDS = ['card-share', 'card-market', 'card-settings'];
    // 저장값이 손상돼 배열이 아니어도(.includes 오류 방지) 항상 배열로 읽는다.
    const readHiddenCards = () => {
        const raw = safeParseJSON(localStorage.getItem('hiddenCards'), []);
        return Array.isArray(raw) ? raw : [];
    };
    // 메모 영역은 기본으로 숨겨 두고(기존 사용자 포함), 사용자가 설정에서 켰을 때만 보인다
    // (localStorage 'memoEnabled'). 숨겨도 써 둔 메모 내용은 그대로 남아 있다.
    const isMemoEnabled = () => localStorage.getItem('memoEnabled') === 'true';
    const memoOnBtn = document.getElementById('memo-on');
    const memoOffBtn = document.getElementById('memo-off');
    const hiddenAppList = document.getElementById('hidden-app-list');
    const cardTitle = (card) => { const t = card.querySelector('.text-box h3'); return t ? t.textContent : ''; };
    const setCardHidden = (id, hide) => {
        const list = readHiddenCards().filter(x => x !== id);
        if (hide) list.push(id);
        localStorage.setItem('hiddenCards', JSON.stringify(list));
        applyHiddenStatus();
        if (window.scheduleSettingsSync) window.scheduleSettingsSync();
    };
    // 설정 창의 '숨긴 앱' 목록
    const renderHiddenApps = (hiddenList) => {
        if (!hiddenAppList) return;
        hiddenAppList.innerHTML = '';
        document.querySelectorAll('#main-list .list-card').forEach(card => {
            if (!hiddenList.includes(card.id)) return;
            const row = document.createElement('div');
            row.className = 'hidden-app-row';
            const icon = card.querySelector('.app-icon-img');
            if (icon) { const img = document.createElement('img'); img.src = icon.src; img.alt = ''; row.appendChild(img); }
            const name = document.createElement('span');
            name.textContent = cardTitle(card);
            const btn = document.createElement('button');
            btn.className = 'small-btn';
            btn.textContent = '다시 보이기';
            btn.onclick = () => setCardHidden(card.id, false);
            row.append(name, btn);
            hiddenAppList.appendChild(row);
        });
        if (!hiddenAppList.children.length) {
            const p = document.createElement('p');
            p.className = 'setting-hint';
            p.textContent = '숨긴 앱이 없습니다. 홈에서 앱을 길게 누르면 옮기거나 숨길 수 있어요.';
            hiddenAppList.appendChild(p);
        }
    };
    const applyHiddenStatus = () => {
        const hiddenList = readHiddenCards().filter(id => !UNHIDEABLE_CARDS.includes(id));
        const cards = document.querySelectorAll('.list-card');
        cards.forEach(card => {
            if (hiddenList.includes(card.id)) card.classList.add('user-hidden');
            else card.classList.remove('user-hidden');
        });
        const memoSec = document.getElementById('memo-section');
        if (memoSec) memoSec.classList.toggle('user-hidden', !isMemoEnabled());
        if (memoOnBtn) memoOnBtn.classList.toggle('active', isMemoEnabled());
        if (memoOffBtn) memoOffBtn.classList.toggle('active', !isMemoEnabled());
        renderHiddenApps(hiddenList);
    };
    applyHiddenStatus();
    const setMemoEnabled = (on) => {
        localStorage.setItem('memoEnabled', on ? 'true' : 'false');
        // 이전 방식(숨김 목록의 'memo-section')은 정리한다
        const hiddenList = readHiddenCards();
        if (hiddenList.includes('memo-section')) localStorage.setItem('hiddenCards', JSON.stringify(hiddenList.filter(id => id !== 'memo-section')));
        applyHiddenStatus();
        if (window.scheduleSettingsSync) window.scheduleSettingsSync();
    };
    if (memoOnBtn) memoOnBtn.onclick = () => setMemoEnabled(true);
    if (memoOffBtn) memoOffBtn.onclick = () => setMemoEnabled(false);

    // ===== 앱 길게 누르기: 그대로 끌면 이동, 가만히 누르고 있으면 메뉴(옮기기·숨기기) =====
    const cardMenu = document.getElementById('card-menu');
    const cardMenuBox = document.getElementById('card-menu-box');
    const cardMenuTitle = document.getElementById('card-menu-title');
    const cardMenuMove = document.getElementById('card-menu-move');
    const cardMenuHide = document.getElementById('card-menu-hide');
    const moveBar = document.getElementById('move-bar');
    const moveDoneBtn = document.getElementById('move-done-btn');
    const hideToast = document.getElementById('hide-toast');
    const hideToastText = document.getElementById('hide-toast-text');
    const hideUndoBtn = document.getElementById('hide-undo-btn');
    const LONG_PRESS_MS = 450, PRESS_MOVE_LIMIT = 8;
    let isMoveMode = false;
    let lastDown = null; // 실제로 누른 위치
    let menuCard = null, pressTimer = null, pressStart = null, hideToastTimer = null;
    let pressHeld = false;         // 손가락(마우스)을 아직 떼지 않았는지
    let suppressCardClick = false; // 길게 누른 뒤 손을 뗄 때 생기는 클릭으로 앱이 열리거나 메뉴가 눌리지 않게 한다

    const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
    const isCardMenuOpen = () => modalStack.includes(cardMenu);
    const closeCardMenu = () => { if (isCardMenuOpen()) handleCloseBtnClick(cardMenu); };

    const openCardMenu = (card) => {
        cancelPress();
        if (!cardMenu || !cardMenuBox || isMoveMode || isDragging || isCardMenuOpen()) return;
        if (menuCard) menuCard.classList.remove('menu-target');
        menuCard = card;
        card.classList.add('menu-target'); // 어떤 앱을 골랐는지 보이게 한다
        suppressCardClick = pressHeld;
        if (cardMenuTitle) cardMenuTitle.textContent = cardTitle(card);
        if (cardMenuHide) cardMenuHide.style.display = UNHIDEABLE_CARDS.includes(card.id) ? 'none' : '';
        openModal(cardMenu);
        // 누른 앱 바로 아래에 띄우고, 자리가 모자라면 위에 띄운다
        const r = card.getBoundingClientRect(), w = cardMenuBox.offsetWidth, h = cardMenuBox.offsetHeight;
        const left = Math.min(window.innerWidth - w - 12, Math.max(12, r.left + r.width / 2 - w / 2));
        const below = r.bottom + 8;
        const top = below + h <= window.innerHeight - 12 ? below : Math.max(12, r.top - h - 8);
        cardMenuBox.style.left = left + 'px';
        cardMenuBox.style.top = top + 'px';
        try { if (navigator.vibrate) navigator.vibrate(15); } catch (e) {}
    };
    onCardDragStart = () => { cancelPress(); suppressCardClick = true; closeCardMenu(); };

    // 순서 옮기기 모드: 아이콘이나 손잡이는 잡는 즉시 끌리고, 나머지 부분은 밀어서 스크롤한다.
    // 앱마다 뜨는 − 버튼으로 바로 숨길 수도 있다.
    const setMoveMode = (on) => {
        isMoveMode = on;
        document.body.classList.toggle('move-mode', on);
        document.querySelectorAll('.hide-badge').forEach(b => b.remove());
        if (!on || !listContainer) return;
        listContainer.querySelectorAll('.list-card').forEach(card => {
            if (UNHIDEABLE_CARDS.includes(card.id)) return;
            const badge = document.createElement('button');
            badge.className = 'hide-badge';
            badge.setAttribute('aria-label', cardTitle(card) + ' 숨기기');
            card.appendChild(badge);
        });
    };
    // 메뉴가 쌓아 둔 history 항목을 그대로 이어받아, 뒤로가기로도 옮기기 모드를 끝낼 수 있게 한다.
    const startMoveMode = () => {
        if (!moveBar || !isCardMenuOpen()) return;
        closeModal(cardMenu);
        modalStack.push(moveBar);
        moveBar.style.display = 'flex';
        requestAnimationFrame(() => moveBar.classList.add('show'));
        setMoveMode(true);
    };
    const hideHideToast = () => { clearTimeout(hideToastTimer); if (hideToast) hideToast.classList.remove('show'); };

    if (listContainer) {
        listContainer.addEventListener('pointerdown', (e) => {
            cancelPress();
            const card = e.target.closest('.list-card');
            if (!card || !e.isPrimary || e.button !== 0 || isMoveMode) return;
            pressStart = { x: e.clientX, y: e.clientY };
            pressTimer = setTimeout(() => openCardMenu(card), LONG_PRESS_MS);
        });
    }
    document.addEventListener('pointerdown', (e) => {
        pressHeld = true; suppressCardClick = false;
        lastDown = { x: e.clientX, y: e.clientY };
        if (cardSortable) cardSortable.option('delay', isMoveMode && e.target.closest && e.target.closest('.app-icon-img, .icon-box, .btn-go, .hide-badge') ? 0 : DRAG_DELAY_MS);
    }, true);
    document.addEventListener('pointermove', (e) => {
        if (pressTimer && pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) > PRESS_MOVE_LIMIT) cancelPress();
    }, true);
    const releasePress = () => { cancelPress(); pressHeld = false; };
    document.addEventListener('pointerup', releasePress, true);
    document.addEventListener('pointercancel', releasePress, true);
    document.addEventListener('scroll', cancelPress, { capture: true, passive: true });

    // 카드 영역의 기본 길게 누르기 메뉴(이미지 공유/저장 등)를 막고, 마우스 오른쪽 클릭·
    // 안드로이드 길게 누르기에서도 같은 앱 메뉴를 띄운다.
    document.addEventListener('contextmenu', (e) => {
        if (!e.target.closest) return;
        if (e.target.closest('#card-menu')) { e.preventDefault(); return; }
        const card = e.target.closest('.list-card');
        if (!card) return;
        e.preventDefault();
        openCardMenu(card);
    });

    if (cardMenu) cardMenu.addEventListener('click', (e) => {
        if (suppressCardClick) { suppressCardClick = false; e.stopPropagation(); return; }
        if (e.target === cardMenu) closeCardMenu();
    }, true);
    if (cardMenuMove) cardMenuMove.onclick = () => { hideHideToast(); startMoveMode(); };
    if (moveDoneBtn) moveDoneBtn.onclick = () => { hideHideToast(); handleCloseBtnClick(moveBar); };
    // 휴대폰 브라우저는 아이콘을 눌러도 가까운 − 버튼을 누른 것으로 바꿔 줄 때가 있다.
    // 실제로 누른 위치가 − 버튼 가까이일 때만 숨긴다(키보드로 누른 경우는 그대로 허용).
    const isBadgeTap = (e) => {
        const badge = e.target.closest('.hide-badge');
        if (!badge) return false;
        if (e.detail === 0 || !lastDown) return true;
        const r = badge.getBoundingClientRect();
        return Math.hypot(lastDown.x - (r.left + r.width / 2), lastDown.y - (r.top + r.height / 2)) <= 22;
    };
    const hideCard = (card) => {
        if (!card || UNHIDEABLE_CARDS.includes(card.id)) return;
        setCardHidden(card.id, true);
        if (!hideToast) return;
        if (hideToastText) hideToastText.textContent = cardTitle(card) + ' 숨김 · 설정에서 복원 가능';
        if (hideUndoBtn) hideUndoBtn.onclick = () => { setCardHidden(card.id, false); hideHideToast(); };
        hideToast.classList.add('show');
        clearTimeout(hideToastTimer);
        hideToastTimer = setTimeout(hideHideToast, 5000);
    };
    if (cardMenuHide) cardMenuHide.onclick = () => { const card = menuCard; closeCardMenu(); hideCard(card); };

    if (listContainer) {
        listContainer.onclick = async (e) => {
            const card = e.target.closest('.list-card');
            if (!card) return;
            if (isDragging) return;
            if (isMoveMode) { if (isBadgeTap(e)) hideCard(card); return; }
            if (suppressCardClick) { suppressCardClick = false; return; }

            if (card.id === 'card-ccm') {
                if (modalOverlay.classList.contains('mini-mode')) { maximizePlayer(); } else { openModal(modalOverlay); }
            } else if (card.id === 'card-share') {
                const shareUrl = 'https://csy870617.github.io/faiths/';
                if (navigator.share) { try { await navigator.share({ url: shareUrl }); return; } catch (err) {} }
                try { await navigator.clipboard.writeText(shareUrl); alert('주소가 복사되었습니다!'); } catch (err) { prompt('주소:', shareUrl); }
            } else if (card.id === 'card-settings') {
                openModal(settingsModal);
                renderGoogleButton();
            } else if (card.id === 'card-bible') {
                openModal(bibleModal);
            } else {
                const link = card.getAttribute('data-link');
                const target = card.getAttribute('data-target');
                if (link) {
                    if (target === 'external') { window.open(link, '_blank'); } else { 
                        openInternalBrowser(link, 'default', card.getAttribute('data-allow'));
                    }
                }
            }
        };
    }

    const installBanner = document.getElementById('install-banner');
    const bannerInstallBtn = document.getElementById('banner-install-btn');
    const bannerCloseBtn = document.getElementById('banner-close-btn');
    const bannerNeverBtn = document.getElementById('banner-never-btn');
    let deferredPrompt;
    const showInstallBanner = () => {
        if (localStorage.getItem('installBannerHidden') === 'true') return;
        if (window.matchMedia('(display-mode: standalone)').matches) return;
        setTimeout(() => { if(installBanner) installBanner.classList.add('show'); }, 3000);
    };
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; showInstallBanner(); });
    // iPadOS 13+는 UA가 Mac으로 표기되므로 터치 지원 여부로 함께 판별
    const isIosDevice = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && 'ontouchend' in document);
    if (isIosDevice()) showInstallBanner();
    if (bannerInstallBtn) {
        bannerInstallBtn.onclick = () => {
            installBanner.classList.remove('show');
            if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt.userChoice.then((r) => { deferredPrompt = null; }); }
            else if (isIosDevice()) { if (modalStack.includes(settingsModal)) handleCloseBtnClick(settingsModal); setTimeout(() => openModal(iosModal), 300); }
            else { alert("이미 설치되어 있거나 브라우저 메뉴에서 설치 가능합니다."); }
        };
    }
    if (bannerCloseBtn) bannerCloseBtn.onclick = () => installBanner.classList.remove('show');
    if (bannerNeverBtn) bannerNeverBtn.onclick = () => { installBanner.classList.remove('show'); localStorage.setItem('installBannerHidden', 'true'); };

    const fontSizeSlider = document.getElementById('font-size-slider');
    // 저장소(로컬/클라우드)에 손상된 값이 있어도 글자 크기가 깨지지 않도록
    // 슬라이더 범위(0.9~1.3) 안의 숫자만 통과시킨다. 범위 밖/비숫자는 null.
    const sanitizeTextScale = (value) => {
        const n = parseFloat(value);
        if (isNaN(n) || n < 0.9 || n > 1.3) return null;
        return String(n);
    };
    if (fontSizeSlider) {
        const savedScale = sanitizeTextScale(localStorage.getItem('textScale'));
        if (savedScale) { document.documentElement.style.setProperty('--text-scale', savedScale); fontSizeSlider.value = savedScale; }
        fontSizeSlider.oninput = (e) => { const scale = e.target.value; document.documentElement.style.setProperty('--text-scale', scale); localStorage.setItem('textScale', scale); if (window.scheduleSettingsSync) window.scheduleSettingsSync(); };
    }
    const installAppBtn = document.getElementById('install-app-btn');
    if (installAppBtn) {
        installAppBtn.onclick = () => {
            if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt.userChoice.then((r) => { deferredPrompt = null; }); }
            else if (isIosDevice()) { handleCloseBtnClick(settingsModal); setTimeout(() => openModal(iosModal), 350); }
            else { alert("이미 설치되어 있거나 브라우저 메뉴에서 설치 가능합니다."); }
        };
    }

    // ===== 홈 화면 메모장 =====
    // 메모는 [{ id, title, text, color, w, h }] 형태로 localStorage('memos')에 저장한다.
    // w: 메모 목록 너비 대비 비율, h: 입력칸 높이(px). 크기는 아래 정해진 단계 중 하나로만 바뀐다.
    const MEMO_COLORS = ['#FFF4B8', '#FFD6E0', '#D6EBFF', '#D7F5DD', '#E8DEFF', '#FFFFFF'];
    const MEMO_LEGACY_H = { s: 80, m: 150, l: 260 }; // 이전 버전의 작게/보통/크게
    const MEMO_W_STEPS = [1 / 3, 1 / 2, 1];       // 너비: 1/3, 절반, 한 줄 전체
    const MEMO_H_STEPS = [80, 150, 260, 400];     // 높이: 작게, 보통, 크게, 아주 크게
    const MEMO_MIN_W = 160, MEMO_GAP = 12;
    // 가장 가까운 단계로 맞춘다
    const snapTo = (v, steps) => steps.reduce((best, s) => Math.abs(s - v) < Math.abs(best - v) ? s : best, steps[0]);
    const MEMO_MAX = 20;
    const memoList = document.getElementById('memo-list');
    const memoAddBtn = document.getElementById('memo-add-btn');
    const newMemo = () => ({ id: 'm' + Date.now() + Math.floor(Math.random() * 1000), title: '', text: '', color: MEMO_COLORS[0], w: 1 / 2, h: 150 }); // 새 메모는 절반 너비
    const clampNum = (v, min, max, fallback) => { const n = Number(v); return isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

    // 처음 방문하면 빈 메모 1장을 보여주고, 저장값이 손상돼도 안전한 값만 사용한다.
    const sanitizeMemos = (raw) => {
        if (!Array.isArray(raw)) return [];
        return raw.filter(m => m && typeof m === 'object').slice(0, MEMO_MAX).map(m => ({
            id: typeof m.id === 'string' ? m.id : newMemo().id,
            title: typeof m.title === 'string' ? m.title.slice(0, 100) : '',
            text: typeof m.text === 'string' ? m.text : '',
            color: MEMO_COLORS.includes(m.color) ? m.color : MEMO_COLORS[0],
            w: snapTo(clampNum(m.w, 0, 1, 1), MEMO_W_STEPS),
            h: snapTo(clampNum(m.h, 0, 2000, MEMO_LEGACY_H[m.size] || 150), MEMO_H_STEPS)
        }));
    };
    const readMemos = () => {
        const raw = safeParseJSON(localStorage.getItem('memos'), null);
        if (raw === null) return [newMemo()];
        return sanitizeMemos(raw);
    };
    let memos = readMemos();
    let memosDirty = false; // 이 기기에서 바꿨지만 아직 클라우드에 올리지 않은 메모가 있는지
    let selectedMemoId = null; // 선택된(색·삭제 버튼이 보이는) 메모
    // 사용자가 메모를 바꾼 시각을 함께 기록해, 기기 간 동기화 때 더 최근 쪽을 기준으로 삼는다.
    const saveMemos = () => {
        try {
            localStorage.setItem('memos', JSON.stringify(memos));
            localStorage.setItem('memosUpdatedAt', String(Date.now()));
        } catch (e) {}
        memosDirty = true;
        if (window.scheduleSettingsSync) window.scheduleSettingsSync();
    };

    // 비율 w만큼의 너비. 같은 줄에 놓인 메모 사이 간격(gap)까지 고려해 1/w개가 한 줄에 들어가게 한다.
    const memoWidthCss = (w) => w >= 1 ? '100%' : 'calc(' + (w * 100) + '% - ' + ((1 - w) * MEMO_GAP) + 'px)';

    const renderMemos = () => {
        if (!memoList) return;
        memoList.innerHTML = '';
        if (memos.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'memo-empty';
            empty.innerText = "오른쪽 위 + 버튼을 눌러 메모를 남겨보세요.";
            memoList.appendChild(empty);
            return;
        }
        memos.forEach(memo => {
            const card = document.createElement('div');
            card.className = 'memo-card';
            card.dataset.id = memo.id;
            if (memo.id === selectedMemoId) card.classList.add('selected');
            card.style.background = memo.color;
            card.style.width = memoWidthCss(memo.w);

            const tools = document.createElement('div');
            tools.className = 'memo-tools';
            const title = document.createElement('input');
            title.className = 'memo-title';
            title.type = 'text';
            title.placeholder = '제목';
            title.maxLength = 100;
            title.value = memo.title;
            title.oninput = () => { memo.title = title.value; saveMemos(); };
            const colorBtn = document.createElement('button');
            colorBtn.className = 'memo-tool';
            colorBtn.setAttribute('aria-label', '색 바꾸기');
            colorBtn.innerHTML = '<span class="memo-color-dot"></span>색';
            colorBtn.querySelector('.memo-color-dot').style.background = memo.color;
            const delBtn = document.createElement('button');
            delBtn.className = 'memo-tool';
            delBtn.setAttribute('aria-label', '메모 삭제');
            delBtn.innerText = '✕';
            // 순서 이동 손잡이: 입력칸을 길게 누르면 휴대폰의 글자 선택이 먼저 동작해
            // 끌기가 취소되므로, 글자 칸이 아닌 이 손잡이를 길게 눌러 옮긴다.
            const grip = document.createElement('span');
            grip.className = 'memo-grip';
            grip.setAttribute('aria-label', '길게 눌러 순서 이동');
            grip.innerHTML = '<svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor"><circle cx="2" cy="2" r="1.6"/><circle cx="8" cy="2" r="1.6"/><circle cx="2" cy="8" r="1.6"/><circle cx="8" cy="8" r="1.6"/><circle cx="2" cy="14" r="1.6"/><circle cx="8" cy="14" r="1.6"/></svg>';
            tools.append(grip, title, colorBtn, delBtn);

            const palette = document.createElement('div');
            palette.className = 'memo-palette';
            MEMO_COLORS.forEach(c => {
                const sw = document.createElement('button');
                sw.className = 'memo-swatch' + (c === memo.color ? ' active' : '');
                sw.style.background = c;
                sw.setAttribute('aria-label', '메모 색 ' + c);
                sw.onclick = () => { memo.color = c; saveMemos(); renderMemos(); };
                palette.appendChild(sw);
            });

            const text = document.createElement('textarea');
            text.className = 'memo-text';
            text.placeholder = '메모를 입력하세요';
            text.value = memo.text;
            text.style.height = memo.h + 'px';
            text.oninput = () => { memo.text = text.value; saveMemos(); };

            // 오른쪽 아래 모서리 손잡이: 끌면 가로·세로가 정해진 크기 단계로 바뀐다 (마우스·터치 공통)
            const handle = document.createElement('div');
            handle.className = 'memo-resize';
            handle.setAttribute('aria-label', '크기 조절');
            handle.onpointerdown = (e) => {
                e.preventDefault();
                const listW = memoList.clientWidth;
                const startX = e.clientX, startY = e.clientY;
                const startW = card.offsetWidth, startH = text.offsetHeight;
                // 이 화면에서 너무 좁아지는 너비 단계(160px 미만)는 제외한다
                const wSteps = MEMO_W_STEPS.filter(r => r === 1 || r * (listW + MEMO_GAP) - MEMO_GAP >= MEMO_MIN_W);
                try { handle.setPointerCapture(e.pointerId); } catch (err) {}
                card.classList.add('resizing');
                const onMove = (ev) => {
                    const wPx = startW + ev.clientX - startX;
                    const hPx = startH + ev.clientY - startY;
                    memo.w = snapTo((wPx + MEMO_GAP) / (listW + MEMO_GAP), wSteps);
                    memo.h = snapTo(hPx, MEMO_H_STEPS);
                    card.style.width = memoWidthCss(memo.w);
                    text.style.height = memo.h + 'px';
                };
                const onUp = () => {
                    handle.removeEventListener('pointermove', onMove);
                    handle.removeEventListener('pointerup', onUp);
                    handle.removeEventListener('pointercancel', onUp);
                    card.classList.remove('resizing');
                    saveMemos();
                };
                handle.addEventListener('pointermove', onMove);
                handle.addEventListener('pointerup', onUp);
                handle.addEventListener('pointercancel', onUp);
            };

            colorBtn.onclick = () => palette.classList.toggle('show');
            delBtn.onclick = () => {
                if ((memo.text.trim() || memo.title.trim()) && !confirm('이 메모를 삭제할까요?')) return;
                memos = memos.filter(m => m !== memo);
                saveMemos(); renderMemos();
            };

            card.append(tools, palette, text, handle);
            memoList.appendChild(card);
        });
    };
    renderMemos();

    // 메모를 누르면 '선택' 상태가 되어 색·삭제 버튼이 보이고, 메모 밖을 누르면 다시 숨긴다.
    document.addEventListener('pointerdown', (e) => {
        const card = e.target.closest ? e.target.closest('.memo-card') : null;
        const id = card ? card.dataset.id : null;
        if (id === selectedMemoId) return;
        selectedMemoId = id;
        if (!memoList) return;
        memoList.querySelectorAll('.memo-card').forEach(c => {
            const on = c.dataset.id === id;
            c.classList.toggle('selected', on);
            if (!on) { const pal = c.querySelector('.memo-palette'); if (pal) pal.classList.remove('show'); }
        });
    }, true);

    // 메모 순서 바꾸기: 메모 왼쪽 위 손잡이(⠿)를 길게 눌러(마우스는 바로) 끌어서 옮긴다.
    if (memoList && typeof Sortable !== 'undefined') {
        new Sortable(memoList, {
            draggable: '.memo-card', handle: '.memo-grip',
            delay: 300, delayOnTouchOnly: true, touchStartThreshold: 8,
            animation: 150, ghostClass: 'memo-ghost', chosenClass: 'memo-chosen',
            forceFallback: true, fallbackClass: 'memo-drag', fallbackTolerance: 5,
            onStart: () => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); },
            onEnd: () => {
                const order = Array.from(memoList.querySelectorAll('.memo-card')).map(c => c.dataset.id);
                const byId = {};
                memos.forEach(m => { byId[m.id] = m; });
                const reordered = order.map(id => byId[id]).filter(Boolean);
                if (reordered.length === memos.length) { memos = reordered; saveMemos(); }
            }
        });
    }

    if (memoAddBtn) {
        memoAddBtn.onclick = () => {
            if (memos.length >= MEMO_MAX) { alert('메모는 최대 ' + MEMO_MAX + '개까지 만들 수 있습니다.'); return; }
            memos.push(newMemo());
            saveMemos(); renderMemos();
            const last = memoList && memoList.querySelector('.memo-card:last-child .memo-text');
            if (last) last.focus();
        };
    }

    // ===== 구글 통합 로그인 (SSO 허브) =====
    // FAITHS에서 한 번 로그인하면, 같은 origin의 연결 앱(iframe)에 Google ID 토큰을
    // 넘겨줘 각 앱이 자기 Firebase 프로젝트에 자동 로그인하도록 한다.
    const GOOGLE_CLIENT_ID = '702745292814-3982jsolqu1lv3q68fmcqbue2c4af3gg.apps.googleusercontent.com';
    const SSO_ALLOWED_ORIGINS = ['https://csy870617.github.io']; // 토큰을 전달할 자식 앱 origin
    let currentGoogleIdToken = null;

    const parseJwt = (token) => {
        try {
            const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            const json = decodeURIComponent(atob(base64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
            return JSON.parse(json);
        } catch (e) { return null; }
    };

    const googleSigninArea = document.getElementById('google-login-area');     // 설정 창의 로그인 버튼 자리(로그아웃 상태)
    const googleAccount = document.getElementById('google-account');           // 설정 창의 연결된 계정 줄(로그인 상태)
    const googleAccountEmail = document.getElementById('google-account-email');
    const googleLogoutBtn = document.getElementById('google-logout-btn');
    const googleReauthDot = document.getElementById('google-reauth-dot');     // 재로그인 필요 시 설정 아이콘에 표시하는 점
    const googleLoginHint = document.getElementById('google-login-hint');
    const LOGIN_HINT = googleLoginHint ? googleLoginHint.textContent : '';
    let googleReady = false, googleButtonRendered = false;
    let currentGoogleEmail = null;

    // 자동 팝업 대신 설정 아이콘에 작은 점만 표시해 재로그인이 필요함을 알린다.
    // 이미 로그인 상태로 표시 중이면(예: 파이어베이스 세션 복원) 점을 띄우지 않는다.
    const setReauthHint = (show) => {
        const on = !!show && !currentGoogleEmail;
        if (googleReauthDot) googleReauthDot.classList.toggle('show', on);
        if (googleLoginHint) googleLoginHint.textContent = on ? '로그인이 만료되었습니다. 다시 로그인해 주세요.' : LOGIN_HINT;
    };

    const updateGoogleUI = (payload) => {
        const loggedIn = !!(payload && payload.email);
        currentGoogleEmail = loggedIn ? payload.email : null;
        if (googleSigninArea) googleSigninArea.style.display = loggedIn ? 'none' : 'flex';
        if (googleAccount) googleAccount.style.display = loggedIn ? 'flex' : 'none';
        if (googleAccountEmail) googleAccountEmail.textContent = loggedIn ? payload.email : '';
        if (!loggedIn) renderGoogleButton();
        if (loggedIn) setReauthHint(false);
    };

    if (googleLogoutBtn) {
        googleLogoutBtn.onclick = () => {
            if (confirm('구글 계정 연결을 해제할까요?\n' + (currentGoogleEmail || ''))) {
                currentGoogleIdToken = null;
                localStorage.removeItem('googleLinked');
                setReauthHint(false);
                try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (e) {}
                try { if (window.firebase && firebase.auth) firebase.auth().signOut(); } catch (e) {}
                updateGoogleUI(null);
            }
        };
    }

    let lastTokenTime = 0; // 마지막으로 Google ID 토큰을 받은 시각(무음 갱신 판단용)

    // GIS 로그인 콜백: Google ID 토큰(JWT) 수신
    window.handleGoogleCredential = (response) => {
        if (!response || !response.credential) return;
        currentGoogleIdToken = response.credential;
        lastTokenTime = Date.now();
        localStorage.setItem('googleLinked', 'true');
        updateGoogleUI(parseJwt(currentGoogleIdToken));
        if (window.ensureFirebaseSignedIn) window.ensureFirebaseSignedIn(); // 설정 동기화용 Firebase 로그인
        // 이미 열려 있는 연결 앱(iframe)에도 즉시 밀어넣어 준다
        const frame = document.getElementById('browser-frame');
        if (frame && frame.contentWindow) {
            try { frame.contentWindow.postMessage({ type: 'faiths-google-idtoken', idToken: currentGoogleIdToken }, 'https://csy870617.github.io'); } catch (e) {}
        }
    };

    // 로그인 유지: Google ID 토큰은 약 1시간 후 만료된다. 예전에는 만료 전에
    // google.accounts.id.prompt()로 재발급을 시도했으나, 이 방식은 기기에 따라
    // 화면 하단에 로그인 창(One Tap/FedCM UI)이 뜨는 문제가 있었다. 이제는 팝업을
    // 띄우지 않고, 설정 아이콘에 살짝 표시(점)만 해서 사용자가 직접 눌러
    // 재연결하도록 안내한다.
    const refreshGoogleTokenIfStale = () => {
        if (localStorage.getItem('googleLinked') !== 'true') return;
        if (Date.now() - lastTokenTime < 45 * 60 * 1000) return; // 아직 신선하면 스킵
        setReauthHint(true);
    };
    setInterval(refreshGoogleTokenIfStale, 5 * 60 * 1000); // 5분마다 만료 임박 여부 확인
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshGoogleTokenIfStale();
    });

    // 연결 앱(iframe)이 토큰을 요청하면, origin을 검증한 뒤 전달한다
    window.addEventListener('message', (e) => {
        if (!SSO_ALLOWED_ORIGINS.includes(e.origin)) return;
        if (!e.data || e.data.type !== 'faiths-request-idtoken') return;
        if (currentGoogleIdToken && e.source) {
            try { e.source.postMessage({ type: 'faiths-google-idtoken', idToken: currentGoogleIdToken }, e.origin); } catch (err) {}
        }
        refreshGoogleTokenIfStale(); // 다음 요청을 위해 만료 임박 시 미리 갱신
    });

    // 구글 버튼은 자리의 너비를 재서 그리므로, 설정 창이 열려 보이는 상태일 때 한 번만 그린다.
    const renderGoogleButton = () => {
        if (!googleReady || googleButtonRendered || !googleSigninArea || !googleSigninArea.offsetWidth) return;
        try {
            googleSigninArea.innerHTML = '';
            google.accounts.id.renderButton(googleSigninArea, {
                type: 'standard', shape: 'pill', theme: 'outline', size: 'large', text: 'signin_with', locale: 'ko',
                width: Math.min(400, Math.max(200, googleSigninArea.offsetWidth))
            });
            googleButtonRendered = true;
        } catch (e) {}
    };

    const initGoogleSSO = () => {
        if (!(window.google && google.accounts && google.accounts.id)) return false;
        google.accounts.id.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: window.handleGoogleCredential,
            auto_select: true,
            use_fedcm_for_prompt: true,
            cancel_on_tap_outside: false
        });
        googleReady = true;
        renderGoogleButton();
        // 이전에 연결한 사용자면 페이지 로드시 팝업을 띄우지 않고, 아직 토큰을
        // 못 받은 상태에 한해 설정 아이콘에 살짝 표시만 해서 재연결을 안내한다.
        if (localStorage.getItem('googleLinked') === 'true' && !currentGoogleIdToken) {
            setReauthHint(true);
        }
        return true;
    };

    // GIS 라이브러리는 async 로드되므로 준비될 때까지 잠깐 폴링
    let ssoTries = 0;
    (function waitForGIS() {
        if (initGoogleSSO()) return;
        if (ssoTries++ > 50) return; // 약 10초 후 포기
        setTimeout(waitForGIS, 200);
    })();

    // ===== 기기 간 설정/순서 동기화 (Firebase Firestore) =====
    // 로그인하면 클라우드에 저장된 순서/설정을 이 기기에 적용하고, 변경 시 자동 업로드한다.
    const FIREBASE_CONFIG = {
        apiKey: 'AIzaSyB0SJWqE-ecZ3uV9cW3TdYU8Kgmxw2LrYM',
        authDomain: 'faiths-93c4c.firebaseapp.com',
        projectId: 'faiths-93c4c',
        storageBucket: 'faiths-93c4c.firebasestorage.app',
        messagingSenderId: '269816120372',
        appId: '1:269816120372:web:f7848e2bd3693069c17661'
    };
    let fbDb = null, fbAuthReady = false, syncApplying = false, syncTimer = null;
    let syncedUid = null; // 첫 동기화를 마친 계정

    // 클라우드 값을 이 기기에 적용(중복 업로드 방지 플래그 syncApplying 사용)
    const applySyncedSettings = (data) => {
        if (!data) return;
        syncApplying = true;
        let memosNeedUpload = false;
        try {
            if (Array.isArray(data.menuOrder) && listContainer) {
                localStorage.setItem('menuOrder', JSON.stringify(data.menuOrder));
                applyMenuOrder(data.menuOrder);
            }
            if (typeof data.memoEnabled === 'boolean') {
                localStorage.setItem('memoEnabled', String(data.memoEnabled));
            }
            if (Array.isArray(data.hiddenCards)) {
                localStorage.setItem('hiddenCards', JSON.stringify(data.hiddenCards));
            }
            applyHiddenStatus();
            if (data.viewMode === 'grid' || data.viewMode === 'list') {
                setViewMode(data.viewMode);
            }
            const cloudScale = sanitizeTextScale(data.textScale);
            if (cloudScale) {
                document.documentElement.style.setProperty('--text-scale', cloudScale);
                localStorage.setItem('textScale', cloudScale);
                if (fontSizeSlider) fontSizeSlider.value = cloudScale;
            }
            // 메모: 클라우드 쪽이 더 최근이면 받아오고, 이 기기가 더 최근이면 아래에서 올린다.
            // 지금 메모를 입력 중이면 덮어쓰지 않고 다음 동기화 때 반영한다.
            const cloudMemosAt = Number(data.memosUpdatedAt) || 0;
            const localMemosAt = Number(localStorage.getItem('memosUpdatedAt')) || 0;
            const editingMemo = document.activeElement && document.activeElement.matches('.memo-text, .memo-title');
            if (Array.isArray(data.memos) && cloudMemosAt > localMemosAt && !editingMemo) {
                memos = sanitizeMemos(data.memos);
                localStorage.setItem('memos', JSON.stringify(memos));
                localStorage.setItem('memosUpdatedAt', String(cloudMemosAt));
                renderMemos();
            } else if (localMemosAt > cloudMemosAt) {
                memosDirty = true;
                memosNeedUpload = true;
            }
        } catch (e) {} finally { syncApplying = false; }
        if (memosNeedUpload) window.scheduleSettingsSync();
    };

    const gatherSettings = () => {
        const s = {
            hiddenCards: readHiddenCards(),
            viewMode: localStorage.getItem('viewMode') || 'list',
            textScale: sanitizeTextScale(localStorage.getItem('textScale')) || '1',
            updatedAt: Date.now()
        };
        const order = safeParseJSON(localStorage.getItem('menuOrder'), null);
        if (Array.isArray(order)) s.menuOrder = order;
        // 메모 영역 표시 여부는 사용자가 직접 정한 경우에만 올린다(기본값으로 클라우드를 덮지 않도록)
        const memoEnabled = localStorage.getItem('memoEnabled');
        if (memoEnabled === 'true' || memoEnabled === 'false') s.memoEnabled = memoEnabled === 'true';
        // 메모는 이 기기에서 바꾼 경우에만 올린다. 다른 설정만 바꿨을 때 함께 올리면
        // 다른 기기에서 더 최근에 쓴 메모를 옛 내용으로 덮어쓰게 된다.
        const memosAt = Number(localStorage.getItem('memosUpdatedAt')) || 0;
        if (memosDirty && memosAt > 0) { s.memos = memos; s.memosUpdatedAt = memosAt; }
        return s;
    };

    const pushSettings = () => {
        if (!fbDb || !fbAuthReady || !window.firebase) return;
        const user = firebase.auth().currentUser;
        if (!user) return;
        const settings = gatherSettings();
        fbDb.collection('users').doc(user.uid).set(settings, { merge: true }).then(() => {
            // 올리는 동안 메모를 더 고쳤다면 아직 올릴 것이 남은 상태로 둔다
            if (settings.memosUpdatedAt && String(settings.memosUpdatedAt) === localStorage.getItem('memosUpdatedAt')) memosDirty = false;
        }).catch(() => {});
    };

    // 변경 발생 시 1초 디바운스로 업로드(동기화 적용 중에는 무시)
    window.scheduleSettingsSync = () => {
        if (syncApplying) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(flushSettings, 1000);
    };
    const flushSettings = () => { clearTimeout(syncTimer); syncTimer = null; pushSettings(); };

    const pullSettings = (uid) => {
        if (!fbDb) return;
        fbDb.collection('users').doc(uid).get().then(doc => {
            // 로그인 후 첫 동기화가 끝난 뒤에는, 방금 바꾼 설정이 업로드를 기다리는 중이면
            // 옛 클라우드 값으로 되돌리지 않는다.
            if (syncedUid === uid && syncTimer) return;
            syncedUid = uid;
            if (doc.exists) applySyncedSettings(doc.data());
            else { memosDirty = true; pushSettings(); } // 클라우드에 처음이면 현재 로컬 설정을 올려둔다
        }).catch(() => {});
    };

    // 구글 로그인 토큰으로 FAITHS Firebase 세션 생성(설정 저장용)
    window.ensureFirebaseSignedIn = () => {
        if (!(window.firebase && firebase.auth)) return;
        if (!currentGoogleIdToken) return;
        try {
            if (firebase.auth().currentUser) return;
            const cred = firebase.auth.GoogleAuthProvider.credential(currentGoogleIdToken);
            firebase.auth().signInWithCredential(cred).catch((e) => { console.log('FAITHS Firebase 로그인 실패:', e && e.code); });
        } catch (e) {}
    };

    const initFirebaseSync = () => {
        if (!(window.firebase && firebase.initializeApp && firebase.firestore)) return false;
        try {
            if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
            fbDb = firebase.firestore();
            firebase.auth().onAuthStateChanged((user) => {
                fbAuthReady = true;
                if (user) {
                    pullSettings(user.uid);
                    // 브라우저에 파이어베이스 로그인 세션이 남아있으면(재방문), 구글 팝업 없이도
                    // 설정에 로그인 상태를 바로 표시해 매번 다시 로그인할 필요가 없게 한다.
                    if (user.email) updateGoogleUI({ email: user.email });
                }
            });
            return true;
        } catch (e) { return false; }
    };

    // 다른 기기에서 고친 메모·설정이 보이도록, 앱으로 돌아올 때마다 클라우드 값을 다시 확인한다.
    document.addEventListener('visibilitychange', () => {
        if (!fbDb || !window.firebase) return;
        // 변경 직후 앱을 벗어나도 사라지지 않도록, 기다리던 업로드를 바로 보낸다.
        if (document.visibilityState !== 'visible') { if (syncTimer) flushSettings(); return; }
        try { const u = firebase.auth().currentUser; if (u) pullSettings(u.uid); } catch (e) {}
    });

    let fbTries = 0;
    (function waitForFirebase() {
        if (initFirebaseSync()) { window.ensureFirebaseSignedIn(); return; }
        if (fbTries++ > 50) return; // 약 10초 후 포기
        setTimeout(waitForFirebase, 200);
    })();
});