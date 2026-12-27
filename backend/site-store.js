// The public site has a separate data store. It never reads the leads or CRM databases.
export const defaults = {
  rates: {mechanic:1400, electric:1600, engine:1600},
  phones: ['+380638010111'], email: '',
  locality: 'Святопетрівське', street: 'вул. В’ячеслава Чорновола, 35',
  lat: 50.369830, lng: 30.320310,
  theme: {accent:'#ff8045', background:'#0b0e11', surface:'#151b20', text:'#f5f6f8', season:'none'}
};

function luminance(hex) {
  const rgb = hex.slice(1).match(/../g).map(pair => parseInt(pair,16)/255)
    .map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4);
  return .2126*rgb[0] + .7152*rgb[1] + .0722*rgb[2];
}
function contrast(a,b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}

const line = (s,max) => typeof s === 'string' && s.trim() && s.length <= max &&
  !/[<>\p{Cc}\p{Cf}]/u.test(s);
const hex = s => typeof s === 'string' && /^#[a-f0-9]{6}$/i.test(s);
const rate = n => Number.isSafeInteger(n) && n >= 1 && n <= 99999;

// Explicit projection also prevents accidental exposure of future private fields.
export function publicSettings(input) {
  if (!input || !input.rates || !input.theme) return null;
  const {rates, phones, email, locality, street, lat, lng, theme} = input;
  const {mechanic,electric,engine} = rates;
  const {accent,background,surface,text,season} = theme;
  if (![mechanic,electric,engine].every(rate)) return null;
  if (!Array.isArray(phones) || phones.length < 1 || phones.length > 3 ||
      new Set(phones).size !== phones.length ||
      !phones.every(s => typeof s === 'string' && /^\+380\d{9}$/.test(s))) return null;
  if (email !== '' && (!line(email,150) || email.includes('..') || email.includes('.@') ||
      !/^[a-z0-9_+-][a-z0-9_.+-]{0,63}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(email))) return null;
  if (!line(locality,80) || !line(street,150) ||
      !Number.isFinite(lat) || Math.abs(lat)>90 || !Number.isFinite(lng) || Math.abs(lng)>180) return null;
  if (!['none','snow','halloween','summer'].includes(season) ||
      ![accent,background,surface,text].every(hex) ||
      [background,surface].some(c => contrast(c,text)<4.5 || contrast(c,accent)<3)) return null;
  return {
    rates:{mechanic,electric,engine}, phones, email,
    locality:locality.trim(), street:street.trim(), lat, lng,
    theme:{accent,background,surface,text,season}
  };
}

export function createSiteStore(pool) {
  async function query(sql,params=[]) {
    if (!pool) throw new Error('No settings store');
    return (await pool.query(sql,params)).rows;
  }
  function snapshot(row) {
    const settings = publicSettings(row?.config);
    if (!settings) throw new Error('Invalid settings');
    return {settings,revision:row.revision,updatedAt:row.updated_at};
  }
  return {
    async read() {
      return snapshot((await query('SELECT config,revision,updated_at FROM apex_site_settings WHERE singleton'))[0]);
    },
    async write(settings,revision) {
      // Concurrent browser tabs cannot overwrite newer changes by accident.
      const [row] = await query(`UPDATE apex_site_settings SET config=$1::jsonb,
        revision=revision+1,updated_at=now() WHERE singleton AND revision=$2
        RETURNING config,revision,updated_at`,[JSON.stringify(settings),revision]);
      return row ? snapshot(row) : null;
    },
    async list() {
      return query('SELECT username FROM apex_site_admins ORDER BY login');
    },
    async find(login) {
      return (await query('SELECT username,identity_id,verifier FROM apex_site_admins WHERE login=$1',[login]))[0];
    },
    async add(login,username,id,verifier) {
      return (await query(`INSERT INTO apex_site_admins(login,username,identity_id,verifier)
        VALUES ($1,$2,$3,$4) ON CONFLICT (login) DO NOTHING RETURNING username`,[login,username,id,verifier])).length===1;
    },
    async remove(login) {
      await query('DELETE FROM apex_site_admins WHERE login=$1',[login]);
    }
  };
}
