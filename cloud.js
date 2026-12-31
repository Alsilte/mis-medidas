// Cuenta y base de datos en internet (Firebase). Sin configuración no hace nada.
if (self.FIREBASE && self.firebase) {
  const app = firebase.initializeApp(self.FIREBASE), auth = app.auth(), fs = app.firestore();
  auth.languageCode = 'es';
  // Copia en el dispositivo: la app abre y guarda sin conexión, y sube los cambios al volver
  fs.enablePersistence({ synchronizeTabs: true }).catch(() => {});
  const wait = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(no, ms, { code: 'timeout' }))]);
  self.Cuenta = {
    onUser: fn => auth.onAuthStateChanged(fn),
    enter: (mail, pass) => auth.signInWithEmailAndPassword(mail, pass),
    create: (mail, pass) => auth.createUserWithEmailAndPassword(mail, pass),
    reset: mail => auth.sendPasswordResetEmail(mail),
    // Antes de salir espera a que suba todo; después borra la copia de este dispositivo
    async leave() {
      await wait(fs.waitForPendingWrites(), 10000);
      await auth.signOut(); await fs.terminate(); await fs.clearPersistence().catch(() => {});
    },
    store(uid) {
      const base = 'users/' + uid + '/', live = q => (next, err) => q.onSnapshot({ includeMetadataChanges: true }, next, err);
      return {
        doc: p => { const d = fs.doc(base + p); return { set: v => d.set(v), delete: () => d.delete(), onSnapshot: live(d) }; },
        collection: c => ({ limit: n => ({ onSnapshot: live(fs.collection(base + c).limit(n)) }) }),
      };
    },
  };
}
