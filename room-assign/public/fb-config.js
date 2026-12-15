// Firebase 연결 정보 (비밀번호가 아니라 공개돼도 괜찮은 값 — 실제 보호는 firestore.rules가 함)
// 아직 비워 두면 Firebase 대신 이 브라우저에만 저장하는 미리보기 모드로 열려요.
// 주소 끝에 ?mock 을 붙여도 미리보기 모드로 열려요.
window.FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};
