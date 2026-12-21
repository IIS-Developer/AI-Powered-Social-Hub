import { pool } from './src/config/db.js';

async function run() {
  const client = await pool.connect();
  try {
    const c = await client.query("SELECT id, client_code, name FROM clients WHERE client_code = 'shoe'");
    console.log('=== SHOE CLIENT ===');
    console.log(JSON.stringify(c.rows));

    const u = await client.query(`SELECT u.id, u.full_name, u.email, u.user_type, u.is_active, u.client_id FROM client_users u JOIN clients c ON c.id = u.client_id WHERE c.client_code = 'shoe'`);
    console.log('=== SHOE USERS ===');
    console.log(JSON.stringify(u.rows));

    const wa = await client.query(`SELECT wa.id, wa.client_id, wa.label, wa.phone_number, wa.status, wa.is_active FROM whatsapp_accounts wa JOIN clients c ON c.id = wa.client_id WHERE c.client_code = 'shoe'`);
    console.log('=== WHATSAPP ACCOUNTS ===');
    console.log(JSON.stringify(wa.rows));

    const wau = await client.query(`SELECT wau.id, wau.client_id, wau.whatsapp_account_id, wau.user_id, u.full_name, u.email FROM whatsapp_account_users wau JOIN client_users u ON u.id = wau.user_id JOIN clients c ON c.id = wau.client_id WHERE c.client_code = 'shoe'`);
    console.log('=== WHATSAPP ACCOUNT USERS ===');
    console.log(JSON.stringify(wau.rows));
  } finally {
    client.release();
    await pool.end();
  }
}
run().catch(e => { console.error(e.message); process.exit(1); });
