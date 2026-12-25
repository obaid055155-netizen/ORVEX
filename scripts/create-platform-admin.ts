import readline from 'node:readline';
import { initSchema } from '../server/db.js';
import { createPlatformAdmin } from '../server/platformAdmin.js';

function promptLine(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    if (!hidden) {
      rl.question(question, (ans) => {
        rl.close();
        resolve(ans.trim());
      });
      return;
    }

    const stdin = process.stdin;
    const onData = (charBuf: Buffer) => {
      const ch = charBuf.toString('utf8');
      if (ch === '\n' || ch === '\r' || ch === '\u0004') {
        stdin.removeListener('data', onData);
      } else {
        // Mask input without echoing plaintext password
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        process.stdout.write(question);
      }
    };
    stdin.on('data', onData);
    rl.question(question, (ans) => {
      stdin.removeListener('data', onData);
      rl.close();
      process.stdout.write('\n');
      resolve(ans);
    });
  });
}

async function main(): Promise<void> {
  initSchema();

  let email = (process.env.ORVEX_PLATFORM_EMAIL || '').trim();
  let password = process.env.ORVEX_PLATFORM_PASSWORD || '';
  const name = (process.env.ORVEX_PLATFORM_NAME || 'مدير المنصة').trim();

  if (process.stdin.isTTY && process.stdout.isTTY) {
    if (!email) {
      email = await promptLine('أدخل البريد الإلكتروني لمدير المنصة: ');
    }
    if (!password) {
      password = await promptLine('أدخل كلمة المرور المؤقتة (8 أحرف فأكثر): ', true);
    }
  }

  if (!email || !password) {
    console.error('يرجى تمرير ORVEX_PLATFORM_EMAIL و ORVEX_PLATFORM_PASSWORD عبر متغيرات البيئة أو تشغيل السكربت تفاعلياً.');
    process.exit(1);
  }

  const res = createPlatformAdmin({ email, password, name });
  if (!res.created) {
    console.log(`يوجد مدير منصة مسجّل مسبقاً (${res.existingEmail}) — لن يتم إنشاء حساب ثانٍ.`);
    process.exit(0);
  }

  console.log(`تم إنشاء مدير المنصة بنجاح (${res.email}). يلزم تغيير كلمة المرور المؤقتة عند أول تسجيل دخول.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'تعذر إنشاء مدير المنصة.');
  process.exit(1);
});
