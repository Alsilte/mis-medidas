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
        // Ficha aparte para la app de dieta: la lee quien tenga el código, que es imposible de adivinar
        diet: {
          on: next => fs.doc(base + 'profile/dieta').onSnapshot(s => next(s.exists ? s.data().codigo : null), () => {}),
          connect: (code, datos) => fs.batch().set(fs.doc(base + 'profile/dieta'), { codigo: code }).set(fs.doc('compartido/' + code), { uid, datos }).commit(),
          send: (code, datos) => fs.doc('compartido/' + code).set({ uid, datos }),
          stop: code => fs.batch().delete(fs.doc('compartido/' + code)).delete(fs.doc(base + 'profile/dieta')).commit(),
        },
        collection: c => ({ limit: n => ({ onSnapshot: live(fs.collection(base + c).limit(n)) }) }),
      };
    },
  };
}
