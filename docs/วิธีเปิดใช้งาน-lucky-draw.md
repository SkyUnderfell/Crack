# เช็กลิสต์เปิดใช้งานเว็บ Lucky Draw

คู่มือนี้เรียงตามลำดับที่ควรทำ ใช้คำง่าย ๆ และไม่ต้องส่งรหัสลับให้ใครในแชท

## สถานะตอนนี้

- [x] หน้าเว็บและระบบ backend ทำงานในเครื่องได้
- [x] ทดสอบ frontend 31 รายการ และ backend 17 รายการผ่าน
- [x] สร้างไฟล์เว็บสำหรับนำขึ้นใช้งานได้แล้ว
- [x] backend อ่านคลังรางวัลได้: จาน 100 ชิ้น, ชาม 100 ชิ้น, ที่เปิดขวด 100 ชิ้น
- [x] ปรับ Vite ให้รองรับ ngrok domain ได้ยืดหยุ่นขึ้น
- [ ] ยังไม่ได้ทดสอบ LINE Login จนจบ เพราะ localhost ไม่ตรงกับ LIFF HTTPS URL
- [ ] ยังไม่ได้เผยแพร่เว็บขึ้น hosting
- [ ] ยังไม่ได้ทดสอบจับรางวัลบนระบบทดสอบ

## สิ่งที่ต้องมี

- บัญชี Vercel สำหรับหน้าเว็บ
- บัญชี Render สำหรับ backend
- สิทธิ์เข้า LINE Developers และ Supabase
- ค่า LIFF ID, LINE Messaging API credentials และ Supabase keys
- ห้ามส่งค่าเหล่านี้ในแชทหรือใส่ไว้ในโค้ดหน้าเว็บ

## 1. เตรียมโค้ดและตรวจผล

เปิด PowerShell ที่โฟลเดอร์โปรเจกต์ แล้วรัน:

```powershell
npm.cmd test
npm.cmd run build
Set-Location backend
npm.cmd test
```

ถ้าขึ้นว่าผ่านทั้งหมด ให้ทำขั้นต่อไปได้ ถ้ามี error ให้หยุดและแก้ก่อน deploy

## 2. นำ backend ขึ้น Render

1. เข้า Render แล้วเลือก **New > Web Service**
2. เลือก repository ของโปรเจกต์
3. ตั้ง **Root Directory** เป็น `backend`
4. ตั้ง **Build Command** เป็น `npm install`
5. ตั้ง **Start Command** เป็น `npm start`
6. เลือก Node.js 22 ขึ้นไป
7. เพิ่ม Environment Variables ในหน้า Render:

| ชื่อ | ใส่ค่าอะไร |
|---|---|
| `HOST` | `0.0.0.0` |
| `LINE_CHANNEL_ACCESS_TOKEN` | Channel access token จาก LINE Messaging API |
| `LINE_CHANNEL_SECRET` | Channel secret จาก LINE Messaging API |
| `ANNOUNCEMENT_API_TOKEN` | รหัสสุ่มยาวอย่างน้อย 32 ตัว ใช้ป้องกันการส่งประกาศ |
| `SUPABASE_URL` | URL โปรเจกต์ Supabase |
| `SUPABASE_SERVER_KEY` | Secret key ฝั่ง server จาก Supabase เท่านั้น |
| `FRONTEND_ORIGINS` | URL หน้าเว็บ Vercel เช่น `https://ชื่อเว็บ.vercel.app` |

Render กำหนด `PORT` ให้อัตโนมัติ ไม่ต้องใส่เอง

8. ก่อน Deploy backend ให้รัน migration `supabase/migrations/20261217164000_create_line_group_config.sql` ใน Supabase SQL Editor หนึ่งครั้ง
9. กด Deploy แล้วรอให้สถานะเป็น **Live**
10. จด URL ของ backend เช่น `https://ชื่อบริการ.onrender.com`; ไม่ต้องตั้ง Persistent Disk สำหรับ Group ID เพราะเก็บใน Supabase

## 3. นำหน้าเว็บขึ้น Vercel

1. เข้า Vercel แล้วเลือก **Add New > Project**
2. เลือก repository เดียวกัน
3. ตั้ง Build Command เป็น `npm run build`
4. ตั้ง Output Directory เป็น `dist`
5. เพิ่ม Environment Variables:

| ชื่อ | ใส่ค่าอะไร |
|---|---|
| `VITE_SUPABASE_URL` | URL โปรเจกต์ Supabase |
| `VITE_SUPABASE_ANON_KEY` | public anon/publishable key เท่านั้น |
| `VITE_BACKEND_API_URL` | `/api` (Vercel จะส่ง `/api/*` ต่อไปยัง Render ตาม `vercel.json`) |
| `VITE_LIFF_ID` | LIFF ID จาก LINE Developers |
| `VITE_PRIZE_NAME_COLUMN` | `prize_name` |
| `VITE_PRIZE_CATEGORY_COLUMN` | `prize_name` |
| `VITE_PRIZE_STOCK_COLUMN` | `remaining_quantity` |
| `VITE_LINE_AUTH_FUNCTION` | `line-auth` |
| `VITE_DRAW_FUNCTION` | `draw-prize` |

6. กด Deploy แล้วจด URL หน้าเว็บ เช่น `https://ชื่อเว็บ.vercel.app`
7. กลับไป Render แก้ `FRONTEND_ORIGINS` ให้ตรงกับ URL Vercel แบบเป๊ะ ๆ แล้วสั่ง Deploy ใหม่

`VITE_*` เป็นค่าที่อยู่ในหน้าเว็บซึ่งทุกคนมองเห็นได้ ห้ามใส่ Supabase secret key, LINE channel secret หรือรหัสประกาศในตัวแปรเหล่านี้

ถ้าเปลี่ยน URL ของ Render backend ให้แก้ปลายทาง `/api/:path*` ใน `vercel.json` ให้ตรงกับบริการใหม่ แล้ว Deploy หน้าเว็บใหม่

## 4. ตั้งค่า LINE Login (LIFF)

1. เข้า LINE Developers แล้วเปิด Provider และ LINE Login channel ที่ใช้กับงานนี้
2. เปิด LIFF app ที่ถูกต้อง
3. ใส่ **Endpoint URL** เป็น URL Vercel ที่ได้จากขั้นก่อน เช่น `https://ชื่อเว็บ.vercel.app`
4. เปิด scope `openid` และ `profile`
5. Save แล้วเปิด URL เว็บจากโทรศัพท์ หรือ browser ใหม่
6. กดเข้าสู่ระบบ LINE และตรวจว่ากลับมาที่หน้าเว็บได้ พร้อมแสดงชื่อสมาชิก

ถ้า LINE แจ้งว่า URL ไม่ตรง ให้ตรวจ Endpoint URL ว่าเป็น HTTPS และไม่มี localhost หรือ URL เก่าค้างอยู่

## 5. ตรวจ Supabase Functions ก่อนทดสอบ

มี Functions ที่เกี่ยวข้องคือ `line-auth` และ `draw-prize` โค้ดอยู่ใน `supabase/functions/`

1. ใน Supabase Dashboard ตรวจว่า Function ทั้งสองถูก deploy แล้ว
2. ตรวจว่าโค้ดที่ deploy ใช้สัญญาเดียวกับโค้ดในโปรเจกต์นี้
3. ตั้งค่า secrets ฝั่ง Supabase ตามที่ Function ต้องใช้ เช่น LINE Login Channel ID, `APP_SESSION_SECRET`, `SUPABASE_URL` และ `SUPABASE_SECRET_KEYS`
4. ตั้ง `APP_SESSION_SECRET` ค่าเดียวกันให้ `line-auth` และ `draw-prize`
5. Function เหล่านี้ตรวจ LINE token และ app session เอง หากปิดการตรวจ JWT ของ Supabase gateway ต้องมั่นใจว่าการตรวจ token ภายใน Function ยังเปิดอยู่
6. ตรวจสิทธิ์อ่าน inventory ให้เปิดเฉพาะข้อมูลรางวัลที่จำเป็น ห้ามเปิดตารางสมาชิกหรือผลจับรางวัลให้คนทั่วไปอ่าน

อย่าเปลี่ยน schema หรือฟังก์ชันฐานข้อมูล `public.draw_prize(p_line_user_id TEXT)` โดยไม่ตรวจระบบเดิมก่อน

## 6. ทดสอบก่อนเปิดงานจริง

ทำบน staging หรือ Supabase โปรเจกต์ทดสอบก่อน:

- [ ] เปิดหน้าเว็บผ่าน HTTPS ได้
- [ ] เห็นจำนวนรางวัลจากระบบ ไม่ใช่ขีด `—`
- [ ] เข้าระบบ LINE แล้วเห็นชื่อสมาชิก
- [ ] ทดสอบ session หมดอายุและการเข้าสู่ระบบใหม่
- [ ] ใช้บัญชีทดสอบจับรางวัล 1 ครั้ง
- [ ] ลองบัญชีเดิมอีกครั้ง ต้องไม่จับซ้ำ และต้องเห็นรางวัลเดิม
- [ ] ตรวจว่าจำนวนคลังลดตามผลจับจริง
- [ ] ถ้าใช้ประกาศ LINE ให้เพิ่ม bot เข้ากลุ่ม ตรวจ webhook และลองประกาศในกลุ่มทดสอบ

**ห้ามกดจับรางวัลทดสอบบน production** เพราะจะบันทึกผลและเปลี่ยนจำนวนรางวัลจริง

## เรื่อง ngrok ที่พบ

ngrok บนเครื่องนี้เคยเก่าและอัปเดตแล้ว แต่ Windows Defender บล็อกไฟล์ที่อัปเดต จึงยังใช้ tunnel ไม่ได้ อย่าปิด Defender หรือเพิ่มข้อยกเว้นแบบไม่ตรวจสอบ แนะนำให้นำเว็บขึ้น Vercel/Render ตามขั้นตอนนี้แทน ซึ่งได้ HTTPS URL สำหรับ LIFF โดยไม่ต้องเปิด tunnel ในเครื่อง

## ผมช่วยทำส่วนไหนต่อได้

- แก้โค้ดหรือ error จากขั้น build/test/deploy
- ตรวจ log ที่ไม่มี secret เพื่อหาสาเหตุ login หรือ API ล้มเหลว
- ตรวจหน้าเว็บหลัง deploy และทดสอบ inventory แบบอ่านอย่างเดียว
- ช่วยไล่ตั้งค่า LINE/Supabase ตาม error ที่เห็น

ถ้าติดขั้นไหน ส่งข้อความ error หรือภาพหน้าจอมาได้ แต่ปิดบัง token, secret key, รหัสผ่าน และข้อมูลสมาชิกก่อนส่งเสมอ
