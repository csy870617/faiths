// ==========================================
// CCM 유튜브 주소 관리 (랜덤 재생 지원)
// ==========================================
//
// 각 주제 값은 두 가지 형식을 지원합니다.
//  1) 유튜브 재생목록 링크 문자열 (권장): 해당 재생목록 안에서 랜덤으로 재생.
//     재생목록을 유튜브에서 수정하면 앱도 자동으로 최신 목록에서 재생합니다.
//     예) comfort: "https://www.youtube.com/playlist?list=PLxxxxxxxx"
//  2) 개별 영상 URL 배열 (기존 방식): 배열에서 무작위로 한 곡 재생.

const CCM_PLAYLIST = {
    // 1. 힘들고 지칠 때
    comfort: "https://www.youtube.com/playlist?list=PLf0S0SzAlW99lw1tHvzPMJSWPKUGrG3gz",

    // 2. 깊은 기도의 시간
    prayer: "https://www.youtube.com/playlist?list=PLV0pF8dtyZiM",

    // 3. 활기찬 아침
    morning: "https://www.youtube.com/playlist?list=PLXrzajD7aMdA",

    // 4. 잠들기 전 평안
    sleep: "https://www.youtube.com/playlist?list=PLBg0d5ZPYeRc",

    // 5. 신나는 노동요 & 드라이브
    drive: "https://www.youtube.com/playlist?list=PLXqKV2YjItAM",

    // 6. 카페에서 듣는 찬양
    cafe: "https://www.youtube.com/playlist?list=PLPMAn6rfTjkw",

    // 7. 7080 베스트 찬양
    oldies: "https://www.youtube.com/playlist?list=PLa_1KwB4UjHk",

    // 8. 은혜의 찬송가 플리
    hymn: "https://www.youtube.com/playlist?list=PLLvCJ2tsCIZI"
};

// '유튜브 앱으로 듣기'를 켰을 때 재생목록을 곧바로 틀기 위한 곡 번호들(이 가운데 하나부터 시작한다).
// 재생목록에 곡을 더하거나 빼도 그대로 잘 된다. 위의 재생목록 링크를 바꾸면 그 주제는 유튜브 목록 화면으로 열린다.
const CCM_START_SONGS = {
    // comfort
    'PLf0S0SzAlW99lw1tHvzPMJSWPKUGrG3gz': '-b1bWVeZ808 DRN7ICXVTLE WyR8Rd3Ew4Q 5BcTg7uHM68 IWn7YMD-hqQ AjPT8iduqCU D9b_SBEv_XY mfaB_39isDA yIfJfeoq-Mg ivHrvEXzmQ4 nzbE58XN22Q Zuqvvr5N2r8 -QgatKjdB9w NTcmJKyJUQs 3o_ZN4fYviE 9_EYebvV_iA zHfp71hwO2g RlMwaGkAAwI wNem2P_0VHY EghjyEa3waU J-LcwxM8MxI t6vLd7facvQ',
    // prayer
    'PLV0pF8dtyZiM': 'b1XiJeyFdWU f742p7mQ0Ic pEt89CrE-6A JO2tmJ9Fe2M CDAgDlwAdKw _cGvK6tnDJc QP_0LF5wJgE UbHNdDoQJM4 mTwsyeeC4qQ 1r8fqLjcrLs 9_EYebvV_iA 8mh8KGOC28E hrt5gCRZ5jg OK5YHVdtMg4 UWlDq7cIJEA',
    // morning
    'PLXrzajD7aMdA': 'crrfujNlEL8 BrbImlcplw8 HDahzzQdgDU 33GNKakV4JE ZVYM7ui1jXk eVdCLKXin6Y 8TnMhHcgtaU 2Q1HydFeIu4 sPXX2mzOdWA K5SMPEQHh5s mKLsoVZngdU 4YW_krfbiRs op1XZzL0f3o DrKizIOznQA',
    // sleep
    'PLBg0d5ZPYeRc': 'bkmgjSymD60 ILmyikFyUB8 E7DolQMo4lM NmbZoKS0ZPE bOtNmN4CgnM jXOKeRkKGho jDoCHM2BMb4 sT4CnOht0kU 1GL8skLUhdM NL75XwRdAc8 khD1llXgtGE BluA2wG82KI KEN341CJV1E mlyy2XV4Bck',
    // drive
    'PLXqKV2YjItAM': 'kBhMLA_vFgk JjueVUjv_SU oSvJ1aqbmHk a4DQs2lr-aI t_hkY41s-98 y2Oq_WHjIvg BmKQBSKTyjM 5GZYBNpyOvw 50lDpEIZIT8 53i0tYbvFHw p5W6ch5ffcY 9Bw66qpOo_M hs2UPk4FFcQ 7KHbhl_h2fo Av1z2P8tGN0 ZRHv4N-LpSY DmQfTkwFa9c fy9-fqTe16M grv4XnXzzsI ruP7GLxnC5s TpAgPUCDgqQ 57eqKmCuIP4 GnlHHMs7IdU u3DSLg33IZw XwzCsPIp8D0 x3RtGW4neh8',
    // cafe
    'PLPMAn6rfTjkw': 'iH0GqKHeM38 aqS0GgDkrQk XKPgDH-DHHk kewaW2fFT3g QzKwMGicdwU mokZZJhMl8U Yws_Ah98W54 Q6dI6H6j-0U LjQvg1qiuCw AZCxtUAYrUw oiOuMDRQa3U BBRE6TmRYcE Hv90KhTxaLQ JbjvwzxpfIU z9jvL8-7fF0 Rm3kjeGglYQ wUvomTzKygs dQD_strJD2A EZlx1HecvLs L0dQrwWvg0s eS_Gf4wQGnU 5ugujV8D6fk hmb9UdWQULY -RnX7UJxr7o f1DkMU1Fp_8',
    // oldies
    'PLa_1KwB4UjHk': 'jab6jCwxzNQ u-9WdgHn_HI swxnBUZybU0 NKMBuk32VA4 1qa1DcY1fBk kagI5DQZE6U EMKOtN-tkr4 MbYj5vk-9Kc 8ouOjt4hZu0 d6SRU0oXUDA SbWzFNn9G6A',
    // hymn
    'PLLvCJ2tsCIZI': 'Hn1WKNzpzSY qX_KZOCRPsY lZAo5miNkzQ hz2aAVocNkQ MK09F_X-YXA ph72EkaBrog 0e3qeGEIHQk Xsnhus5FkKw J9raooz6DPA y2rglA6hv78 0AFOy8S0PUE',
};
