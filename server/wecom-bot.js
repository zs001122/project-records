import crypto from 'node:crypto';

// 企业微信回调签名使用 token、timestamp、nonce 和密文排序后拼接的 SHA-1。
export function wecomSignature(token, timestamp, nonce, encrypted) {
  return crypto.createHash('sha1')
    .update([token, timestamp, nonce, encrypted].map(value => String(value ?? '')).sort().join(''))
    .digest('hex');
}

export function verifyWecomSignature(token, timestamp, nonce, encrypted, actual) {
  const expected = wecomSignature(token, timestamp, nonce, encrypted);
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(String(actual || ''), 'utf8');
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function aesKeyFromEncodingKey(encodingAesKey) {
  const value = String(encodingAesKey || '').trim();
  if (!value) throw new Error('缺少 EncodingAESKey');
  const key = Buffer.from(`${value}=`, 'base64');
  if (key.length !== 32) throw new Error('EncodingAESKey 格式不正确');
  return key;
}

function stripPkcs7(value) {
  if (!value.length) throw new Error('回调密文为空');
  const count = value[value.length - 1];
  if (count < 1 || count > 32 || count > value.length) throw new Error('回调密文填充不正确');
  for (let index = value.length - count; index < value.length; index += 1) {
    if (value[index] !== count) throw new Error('回调密文填充不正确');
  }
  return value.subarray(0, value.length - count);
}

export function decryptWecomMessage(encrypted, encodingAesKey, corpId = '') {
  const key = aesKeyFromEncodingKey(encodingAesKey);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, key.subarray(0, 16));
  decipher.setAutoPadding(false);
  const padded = Buffer.concat([
    decipher.update(Buffer.from(String(encrypted || ''), 'base64')),
    decipher.final()
  ]);
  const plain = stripPkcs7(padded);
  if (plain.length < 20) throw new Error('回调明文长度不正确');
  const messageLength = plain.readUInt32BE(16);
  const messageStart = 20;
  const messageEnd = messageStart + messageLength;
  if (messageEnd > plain.length) throw new Error('回调消息长度不正确');
  const message = plain.subarray(messageStart, messageEnd).toString('utf8');
  const decryptedCorpId = plain.subarray(messageEnd).toString('utf8');
  const expectedCorpId = String(corpId || '').trim();
  if (expectedCorpId && decryptedCorpId && decryptedCorpId !== expectedCorpId) {
    throw new Error('回调企业标识不匹配');
  }
  return message;
}

// 仅用于测试和内部联调，企微本身只会向平台发送密文。
export function encryptWecomMessage(message, encodingAesKey, corpId = '', randomBytes = crypto.randomBytes(16)) {
  const key = aesKeyFromEncodingKey(encodingAesKey);
  const body = Buffer.concat([
    Buffer.from(randomBytes),
    (() => { const length = Buffer.alloc(4); length.writeUInt32BE(Buffer.byteLength(String(message), 'utf8')); return length; })(),
    Buffer.from(String(message), 'utf8'),
    Buffer.from(String(corpId || ''), 'utf8')
  ]);
  const blockSize = 32;
  const padding = blockSize - (body.length % blockSize) || blockSize;
  const padded = Buffer.concat([body, Buffer.alloc(padding, padding)]);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, key.subarray(0, 16));
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]).toString('base64');
}

function xmlValue(xml, names) {
  for (const name of names) {
    const pattern = new RegExp(`<${name}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]\\s*|([\\s\\S]*?))</${name}>`, 'i');
    const match = pattern.exec(xml);
    if (match) return String(match[1] ?? match[2] ?? '').trim();
  }
  return '';
}

function parseXml(xml) {
  const value = String(xml || '');
  return {
    encrypt: xmlValue(value, ['Encrypt', 'encrypt']),
    signature: xmlValue(value, ['MsgSignature', 'msg_signature', 'Signature', 'signature']),
    timestamp: xmlValue(value, ['TimeStamp', 'Timestamp', 'timestamp']),
    nonce: xmlValue(value, ['Nonce', 'nonce']),
    msgid: xmlValue(value, ['MsgId', 'MsgID', 'msgid', 'message_id']),
    content: xmlValue(value, ['Content', 'content', 'Text', 'text']),
    fromUser: xmlValue(value, ['FromUserName', 'FromUserId', 'FromUserID', 'from_user', 'sender_id']),
    senderName: xmlValue(value, ['SenderName', 'sender_name']),
    projectCode: xmlValue(value, ['ProjectCode', 'project_code', 'projectCode']),
    createTime: xmlValue(value, ['CreateTime', 'create_time', 'created_at'])
  };
}

export function parseWecomPayload(raw) {
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw;
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '');
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { return parseXml(text); }
}

function envelopeFrom(raw) {
  const payload = parseWecomPayload(raw);
  if (payload && typeof payload === 'object' && !Buffer.isBuffer(payload)) {
    const encrypt = payload.encrypt ?? payload.Encrypt ?? '';
    return {
      payload,
      encrypt: String(encrypt || ''),
      signature: payload.msg_signature ?? payload.msgSignature ?? payload.MsgSignature ?? payload.signature ?? payload.Signature ?? '',
      timestamp: payload.timestamp ?? payload.timeStamp ?? payload.TimeStamp ?? '',
      nonce: payload.nonce ?? payload.Nonce ?? ''
    };
  }
  return { payload: {}, encrypt: '', signature: '', timestamp: '', nonce: '' };
}

export function decodeWecomCallback(raw, { token, encodingAesKey = '', corpId = '', signature = '', timestamp = '', nonce = '' } = {}) {
  const envelope = envelopeFrom(raw);
  const encrypted = envelope.encrypt;
  const actualTimestamp = String(timestamp || envelope.timestamp || '');
  const actualNonce = String(nonce || envelope.nonce || '');
  const actualSignature = String(signature || envelope.signature || '');
  if (!encrypted) {
    return { payload: envelope.payload, plainText: '', encrypted: '', timestamp: actualTimestamp, nonce: actualNonce };
  }
  if (!token || !actualTimestamp || !actualNonce || !actualSignature) throw new Error('企微回调签名参数不完整');
  if (!verifyWecomSignature(token, actualTimestamp, actualNonce, encrypted, actualSignature)) throw new Error('企微回调签名无效');
  if (!encodingAesKey) throw new Error('企微回调未配置 EncodingAESKey');
  const plain = decryptWecomMessage(encrypted, encodingAesKey, corpId);
  return { payload: parseWecomPayload(plain), plainText: plain, encrypted, timestamp: actualTimestamp, nonce: actualNonce };
}

function firstValue(payload, paths) {
  for (const path of paths) {
    const value = path.split('.').reduce((current, key) => current == null ? undefined : current[key], payload);
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return '';
}

function unixToIso(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) {
    const date = new Date(numeric < 100000000000 ? numeric * 1000 : numeric);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

export function normalizeWecomBotMessage(payload, { raw = '', timestamp = '', nonce = '' } = {}) {
  const data = payload && typeof payload === 'object' ? payload : {};
  const media = [];
  const imageValues = [];
  if (Array.isArray(data.images)) imageValues.push(...data.images);
  if (data.image) imageValues.push(data.image);
  if (data.Image) imageValues.push(data.Image);
  if (data.file) imageValues.push({ ...data.file, type: 'file' });
  if (data.video) imageValues.push({ ...data.video, type: 'video' });
  if (data.voice) imageValues.push({ ...data.voice, type: 'voice' });
  if (data.mixed && Array.isArray(data.mixed.msg_item)) imageValues.push(...data.mixed.msg_item);
  for (const item of imageValues) {
    if (typeof item === 'string') media.push({ type: 'image', value: item.slice(0, 2000) });
    else if (item && typeof item === 'object') {
      const value = item.url || item.path || item.media_id || item.mediaId || item.value || '';
      if (value) media.push({ type: String(item.type || 'image').slice(0, 30), value: String(value).slice(0, 2000), name: String(item.name || '').slice(0, 200) });
    }
  }
  const msgidValue = firstValue(data, ['msgid', 'messageId', 'message_id', 'MsgId', 'event_id', 'eventId', 'id']);
  const fallbackBase = `${String(raw || JSON.stringify(data))}|${timestamp}|${nonce}`;
  const msgid = String(msgidValue || `wecom-${crypto.createHash('sha256').update(fallbackBase).digest('hex').slice(0, 32)}`).trim().slice(0, 200);
  const textValue = firstValue(data, ['content', 'text.content', 'text', 'Content', 'body', 'message.content', 'msg.content', 'mixed.msg_item.0.text.content']);
  const senderValue = firstValue(data, ['senderId', 'sender_id', 'senderid', 'fromUser', 'from_user', 'from.userid', 'from.user_id', 'FromUserName', 'userid', 'userId']);
  const senderName = firstValue(data, ['senderName', 'sender_name', 'sendername', 'from.name', 'from.user_name', 'name']);
  const projectCode = firstValue(data, ['projectCode', 'project_code', 'project.code', 'ProjectCode']);
  const receivedAt = unixToIso(firstValue(data, ['receivedAt', 'received_at', 'createTime', 'create_time', 'timestamp', 'CreateTime'])) || new Date().toISOString();
  return {
    msgid,
    projectCode: String(projectCode || '').trim() || null,
    senderId: String(senderValue || '').trim(),
    senderName: String(senderName || '').trim(),
    content: String(textValue || '').trim(),
    media,
    receivedAt,
    chatId: String(firstValue(data, ['chatid', 'chatId', 'chat_id']) || '').trim(),
    chatType: String(firstValue(data, ['chattype', 'chatType', 'chat_type']) || '').trim(),
    aibotId: String(firstValue(data, ['aibotid', 'aiBotId', 'aibot_id']) || '').trim()
  };
}
