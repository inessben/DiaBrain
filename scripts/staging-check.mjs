/**
 * Essai complet d'un environnement déployé (staging). Mode d'emploi : docs/staging.md.
 *
 *   node scripts/staging-check.mjs --api https://… --web https://… --email adresse@…
 *
 * Crée un compte, déroule le parcours d'une personne, puis supprime ce compte. Ne touche à
 * aucun autre. Ni mot de passe, ni jeton, ni URL signée ne sont affichés.
 * Code de sortie : 0 si tout passe, 1 si une étape échoue, 2 si la commande est incomplète.
 */
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const USAGE = `Usage : node scripts/staging-check.mjs --api <url> --web <url> --email <adresse>
  --email      adresse que vous pouvez lire, sans compte DiaBrain existant
  --skip-mail  ne pas attendre l'e-mail de vérification (l'essai est alors incomplet)`;

function readOptions() {
  try {
    const { values } = parseArgs({
      options: {
        api: { type: 'string' },
        web: { type: 'string' },
        email: { type: 'string' },
        'skip-mail': { type: 'boolean', default: false },
      },
    });
    if (!values.api || !values.web || !values.email) throw new Error('option manquante');
    return {
      api: new URL(values.api).origin,
      web: new URL(values.web).origin,
      email: values.email.trim().toLowerCase(),
      skipMail: values['skip-mail'],
    };
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
}

const { api: API, web: WEB, email: EMAIL, skipMail } = readOptions();
const isLocal = (origin) => ['localhost', '127.0.0.1'].includes(new URL(origin).hostname);
const password = randomBytes(24).toString('base64url');
const problems = [];
const warnings = [];
let token;
let accountCreated = false;

class StepError extends Error {}
const check = (condition, message) => {
  if (!condition) throw new StepError(message);
};
const warn = (message) => {
  warnings.push(message);
  console.log(`  !  ${message}`);
};

/** Une étape ratée n'arrête pas les suivantes ; `undefined` signale son échec à qui en dépend. */
async function step(name, run) {
  try {
    const value = await run();
    console.log(`  ok ${name}`);
    return value ?? true;
  } catch (err) {
    const cause = err.cause?.code ? ` (${err.cause.code})` : '';
    problems.push(name);
    console.log(`  X  ${name}\n     ${err.message}${cause}`);
    return undefined;
  }
}

const http = (url, init = {}) =>
  fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'manual', ...init });

/** Appel de l'API ; échoue si le code n'est pas celui attendu. */
async function call(method, path, { body, expect = 200, auth = true } = {}) {
  const res = await http(`${API}${path}`, {
    method,
    headers: {
      ...(auth && token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    // Page d'erreur du proxy plutôt que réponse de l'API : le code suffit.
  }
  check(
    res.status === expect,
    `${method} ${path.split('?')[0]} : ${res.status} au lieu de ${expect}` +
      (json?.error ? ` (${JSON.stringify(json.error).slice(0, 200)})` : ''),
  );
  return json;
}

/** Relit jusqu'à obtenir une valeur : le worker travaille en arrière-plan. */
async function waitFor(seconds, message, read) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await read();
    if (value) return value;
    check(Date.now() < end, message);
    await sleep(3000);
  }
}

/** Petit PDF valide ; un contenu différent à chaque essai. */
function samplePdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ];
  let pdf = `%PDF-1.4\n% essai ${randomBytes(8).toString('hex')}\n`;
  const offsets = objects.map((object, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 4\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

const connectSources = (res) =>
  (res.headers.get('content-security-policy') ?? '').match(/connect-src ([^;]*)/)?.[1].split(' ') ??
  [];

async function checkPublic() {
  console.log('\nAccès public');
  await step("L'API répond et joint la base", async () => {
    await call('GET', '/health');
    await call('GET', '/health/ready');
  });
  for (const [name, origin] of [
    ["l'API", `${API}/health`],
    ['le site', `${WEB}/`],
  ]) {
    if (isLocal(origin)) {
      warn(`HTTPS non vérifié pour ${name} : adresse locale.`);
      continue;
    }
    await step(`HTTPS imposé pour ${name}`, async () => {
      check(origin.startsWith('https://'), "L'adresse donnée n'est pas en HTTPS.");
      const secure = await http(origin);
      check(secure.headers.has('strict-transport-security'), 'En-tête HSTS absent.');
      const plain = await http(origin.replace('https://', 'http://')).catch(() => null);
      // Port 80 fermé : rien ne circule en clair non plus.
      const target = plain?.headers.get('location') ?? '';
      check(
        !plain || (plain.status >= 300 && plain.status < 400 && target.startsWith('https://')),
        'Le HTTP simple répond sans rediriger vers HTTPS.',
      );
    });
  }
  const sources = await step("Le site s'affiche et autorise cette API", async () => {
    const pages = await Promise.all(
      ['/', '/inscription', '/connexion', '/confidentialite'].map((path) => http(`${WEB}${path}`)),
    );
    for (const page of pages) check(page.status === 200, `${page.url} : ${page.status}`);
    const allowed = connectSources(pages[0]);
    check(
      allowed.includes(API),
      `La CSP n'autorise pas ${API} : recompiler le site avec NEXT_PUBLIC_API_URL.`,
    );
    if ((await pages[3].text()).includes('COMPLÉTER'))
      warn('Pages légales : il reste des passages « À COMPLÉTER ».');
    return allowed;
  });
  await step("L'API accepte le site et refuse les autres origines", async () => {
    const allowedFor = async (origin) =>
      (await http(`${API}/health`, { headers: { origin } })).headers.get(
        'access-control-allow-origin',
      );
    check((await allowedFor(WEB)) === WEB, `${WEB} absent de API_CORS_ORIGIN.`);
    const other = await allowedFor('https://autre-site.example');
    check(
      other !== '*' && other !== 'https://autre-site.example',
      'Une origine inconnue est acceptée.',
    );
  });
  await step('Les données sont fermées sans connexion', () =>
    call('GET', '/v1/me', { expect: 401, auth: false }),
  );
  return Array.isArray(sources) ? sources : [];
}

async function checkMail() {
  console.log('\nE-mail');
  if (skipMail) return warn('E-mail de vérification non testé (--skip-mail).');
  await step("L'e-mail de vérification arrive et son lien fonctionne", async () => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const link = await prompt
      .question(`     Collez ici le lien reçu à ${EMAIL} (Entrée si rien n'arrive) : `)
      .finally(() => prompt.close());
    const mailToken = link.match(/[?&]token=([\w-]+)/)?.[1];
    check(mailToken, "Pas de lien. Vérifier les indésirables, le journal de l'API et Brevo.");
    check(link.trim().startsWith(`${WEB}/`), `Le lien ne mène pas à ${WEB} : vérifier APP_URL.`);
    await call('POST', '/v1/auth/verify-email', { body: { token: mailToken }, expect: 204 });
    check((await call('GET', '/v1/me')).emailVerified, "L'adresse n'est pas marquée vérifiée.");
  });
}

async function checkEmergency(profileId) {
  console.log("\nCarte d'urgence");
  const base = `/v1/profiles/${profileId}/emergency-card`;
  return step('Le lien public marche, puis se coupe', async () => {
    await call('PUT', base, { body: { displayName: 'Essai Staging', allergies: ['Aucune'] } });
    const share = () => call('POST', `${base}/shares`, { body: { label: 'Essai' }, expect: 201 });
    const first = await share();
    const card = await call('GET', first.path, { auth: false });
    check(card.displayName === 'Essai Staging', 'La carte affichée ne correspond pas.');
    await call('DELETE', `${base}/shares/${first.id}`, { expect: 204 });
    await call('GET', first.path, { auth: false, expect: 404 });
    // Gardé ouvert : doit se fermer avec la suppression du compte.
    return (await share()).path;
  });
}

async function upload(base, title, content) {
  const { document, upload: target } = await call('POST', base, {
    body: { title, kind: 'other', mimeType: 'application/pdf', sizeBytes: content.length },
    expect: 201,
  });
  const res = await http(target.url, { method: 'PUT', headers: target.headers, body: content });
  check(res.ok, `Le stockage refuse l'envoi : ${res.status}. Vérifier les variables S3_*.`);
  await call('POST', `${base}/${document.id}/complete`);
  return { id: document.id, target };
}

async function checkVault(profileId, siteSources) {
  console.log('\nDocuments (stockage, worker, antivirus)');
  const base = `/v1/profiles/${profileId}/vault/documents`;
  const content = samplePdf();
  const processed = (id) =>
    waitFor(
      120,
      'Toujours « en attente » après 2 minutes : vérifier le worker, puis CLAMAV_HOST.',
      async () => {
        const { documents } = await call('GET', base);
        const { processing } = documents.find((d) => d.id === id) ?? {};
        return processing?.status !== 'pending' && processing;
      },
    );

  const sent = await step("Un document s'envoie", () => upload(base, 'Essai', content));
  if (!sent) return undefined;

  await step('Un navigateur peut envoyer depuis le site', async () => {
    const { url, headers } = sent.target;
    const preflight = await http(url, {
      method: 'OPTIONS',
      headers: {
        origin: WEB,
        'access-control-request-method': 'PUT',
        'access-control-request-headers': Object.keys(headers).join(',').toLowerCase(),
      },
    });
    const origin = preflight.headers.get('access-control-allow-origin');
    check(preflight.ok && (origin === WEB || origin === '*'), `CORS du bucket : ajouter ${WEB}.`);
    const storage = new URL(url).origin;
    check(
      siteSources.includes(storage),
      `La CSP du site n'autorise pas ${storage} : recompiler avec STORAGE_PUBLIC_URL.`,
    );
  });
  await step('Le bucket est fermé sans URL signée', async () => {
    const res = await http(sent.target.url.split('?')[0]);
    check([401, 403, 404].includes(res.status), `Réponse ${res.status} : le bucket est public.`);
  });

  const ready = await step('Le worker et l’antivirus valident le document', async () => {
    const { status, reason } = await processed(sent.id);
    check(status === 'ready', `Document refusé : ${reason}.`);
  });
  const url =
    ready &&
    (await step('Le document téléchargé est identique', async () => {
      const download = await call('GET', `${base}/${sent.id}/download`);
      const res = await http(download.url);
      check(res.ok, `Téléchargement : ${res.status}.`);
      check(Buffer.from(await res.arrayBuffer()).equals(content), 'Le contenu a changé.');
      return download.url;
    }));

  if (ready)
    await step('Un faux PDF est refusé', async () => {
      const fake = await upload(base, 'Faux PDF', Buffer.from('Ceci est du texte, pas un PDF.'));
      check((await processed(fake.id)).status === 'rejected', 'Le faux PDF a été accepté.');
    });
  return url;
}

async function checkReminder(profileId) {
  console.log('\nRappel');
  await step('Un rappel arrivé à échéance crée une notification', async () => {
    const title = `Essai ${randomBytes(4).toString('hex')}`;
    await call('POST', `/v1/profiles/${profileId}/reminders`, {
      body: { title, kind: 'custom', firstAt: new Date().toISOString() },
      expect: 201,
    });
    await waitFor(150, 'Rien après 2 min 30 : le worker ne tourne pas.', async () => {
      const { notifications } = await call('GET', '/v1/notifications?limit=50');
      return notifications.some((n) => n.kind === 'reminder' && n.title === title);
    });
  });
}

async function checkExport(profileId) {
  console.log('\nExport');
  await step("L'export contient les données, sans secret", async () => {
    const data = await call('GET', '/v1/me/export');
    const profile = data.user.profiles.find((p) => p.id === profileId);
    check(profile?.documents.length > 0, 'Profil ou documents absents.');
    const found = /"(passwordHash|tokenHash|storageKey|refreshToken)"/.exec(JSON.stringify(data));
    check(!found, `Champ interne exporté : ${found?.[1]}.`);
  });
}

async function deleteAccount(fileUrl, emergencyPath) {
  console.log('\nSuppression du compte');
  const deleted = await step(
    'Le compte se supprime avec le bon mot de passe seulement',
    async () => {
      await call('DELETE', '/v1/me', { body: { password: 'mauvais-mot-de-passe' }, expect: 401 });
      await call('DELETE', '/v1/me', { body: { password }, expect: 204 });
      accountCreated = false;
    },
  );
  if (!deleted) return;
  await step('La connexion est refusée ensuite', () =>
    call('POST', '/v1/auth/login', { body: { email: EMAIL, password }, expect: 401 }),
  );
  if (typeof fileUrl === 'string')
    await step('Le fichier a quitté le stockage', async () => {
      const { status } = await http(fileUrl);
      check(status === 404, `Réponse ${status} au lieu de 404 : fichier encore présent ?`);
    });
  if (typeof emergencyPath === 'string')
    await step("Le lien d'urgence est coupé", () =>
      call('GET', emergencyPath, { auth: false, expect: 404 }),
    );
}

console.log(`Essai de ${API} et ${WEB}`);
const siteSources = await checkPublic();

console.log('\nCompte');
let profileId;
try {
  await step('Inscription', async () => {
    const session = await call('POST', '/v1/auth/register', {
      body: {
        email: EMAIL,
        password,
        firstName: 'Essai',
        timezone: 'Europe/Paris',
        acceptTerms: true,
        oldEnough: true,
        deviceName: 'Essai du staging',
      },
      expect: 201,
      auth: false,
    });
    accountCreated = true;
    token = session.accessToken;
    profileId = (await call('POST', '/v1/profiles', { body: { firstName: 'Essai' }, expect: 201 }))
      .id;
  });
  if (profileId) {
    await checkMail();
    const emergencyPath = await checkEmergency(profileId);
    const fileUrl = await checkVault(profileId, siteSources);
    await checkReminder(profileId);
    await checkExport(profileId);
    await deleteAccount(fileUrl, emergencyPath);
  }
} finally {
  if (accountCreated) {
    // L'essai s'est interrompu : ne pas laisser de compte derrière lui.
    await call('DELETE', '/v1/me', { body: { password }, expect: 204 }).then(
      () => console.log("\nCompte d'essai supprimé."),
      () => console.log(`\nLe compte ${EMAIL} reste à supprimer (mot de passe oublié, Réglages).`),
    );
  }
}

console.log(
  problems.length === 0
    ? `\nToutes les étapes passent${warnings.length ? `, ${warnings.length} point(s) à regarder` : ''}.`
    : `\n${problems.length} étape(s) en échec :\n${problems.map((p) => `  - ${p}`).join('\n')}`,
);
process.exitCode = problems.length === 0 ? 0 : 1;
