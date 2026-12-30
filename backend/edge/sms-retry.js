import { DurableObject } from 'cloudflare:workers';
import { sendVoucher } from './sms.js';

// One alarm per failed attempt. Only D1 can authorize another submission.
export class SmsRetry extends DurableObject {
  async schedule(job, due) {
    await this.ctx.storage.put('job', job);
    await this.ctx.storage.setAlarm(due);
  }

  async alarm() {
    const job = await this.ctx.storage.get('job');
    if (!job) return;
    await sendVoucher(this.env, job.orderId, job.id, job.attempt);
    await this.ctx.storage.deleteAll();
  }
}
