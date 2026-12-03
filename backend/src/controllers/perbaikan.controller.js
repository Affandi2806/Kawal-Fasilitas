import * as Perbaikan from '../models/perbaikan.model.js';
import * as Laporan from '../models/laporan.model.js';
import { findById as findUser } from '../models/users.model.js';
import { httpError } from '../middlewares/errorHandler.js';
import { flipLaporanToSelesaiIfComplete } from './tugas.controller.js';

const VALID_STATUS = ['dijadwalkan', 'dikerjakan', 'selesai', 'dibatalkan'];

// Cakupan baca per peran: admin semua, tim lapangan hanya perbaikan
// yang ditugaskan kepadanya, warga hanya perbaikan atas laporannya
// sendiri dan tanpa email teknisi (kontak teknisi tidak untuk warga).
function sembunyikanEmailTeknisi(perbaikan) {
  const teknisi = { ...perbaikan.teknisi };
  delete teknisi.email;
  return { ...perbaikan, teknisi };
}

export async function getAll(req, res, next) {
  try {
    const { status, laporan_id, teknisi_id } = req.query;
    if (req.user.role === 'tim_lapangan') {
      // Nilai teknisi_id dari query client selalu diabaikan.
      const data = await Perbaikan.findAll({ status, laporan_id, teknisi_id: req.user.id });
      return res.json({ success: true, data });
    }
    if (req.user.role === 'warga') {
      const laporanSaya = await Laporan.findByUserId(req.user.id);
      const idLaporanSaya = new Set(laporanSaya.map((l) => l.id));
      const data = (await Perbaikan.findAll({ status, laporan_id, teknisi_id }))
        .filter((p) => idLaporanSaya.has(p.laporan_id))
        .map(sembunyikanEmailTeknisi);
      return res.json({ success: true, data });
    }
    res.json({ success: true, data: await Perbaikan.findAll({ status, laporan_id, teknisi_id }) });
  } catch (err) { next(err); }
}

export async function getOne(req, res, next) {
  try {
    const perbaikan = await Perbaikan.findById(req.params.id);
    if (!perbaikan) throw httpError(404, 'Data perbaikan tidak ditemukan');
    if (req.user.role === 'tim_lapangan' && perbaikan.teknisi_id !== req.user.id) {
      throw httpError(403, 'Hanya teknisi yang ditugaskan yang dapat melihat perbaikan ini');
    }
    if (req.user.role === 'warga') {
      const laporan = await Laporan.findById(perbaikan.laporan_id);
      if (!laporan || laporan.user_id !== req.user.id) {
        throw httpError(403, 'Hanya boleh melihat perbaikan pada laporan sendiri');
      }
      return res.json({ success: true, data: sembunyikanEmailTeknisi(perbaikan) });
    }
    res.json({ success: true, data: perbaikan });
  } catch (err) { next(err); }
}

export async function create(req, res, next) {
  try {
    const { laporan_id, teknisi_id, tanggal_mulai, tanggal_selesai, biaya, catatan } = req.body;
    if (!laporan_id) throw httpError(400, 'laporan_id wajib diisi');
    if (!(await Laporan.findById(laporan_id))) throw httpError(404, 'Laporan tidak ditemukan');
    if (teknisi_id) {
      const teknisi = await findUser(teknisi_id);
      if (!teknisi) throw httpError(404, 'Teknisi tidak ditemukan');
      if (teknisi.role !== 'tim_lapangan' && teknisi.role !== 'admin') {
        throw httpError(400, 'User yang ditugaskan harus ber-role tim_lapangan atau admin');
      }
    }
    const perbaikan = await Perbaikan.create({
      laporan_id,
      teknisi_id: teknisi_id ?? null,
      tanggal_mulai: tanggal_mulai ?? null,
      tanggal_selesai: tanggal_selesai ?? null,
      biaya: biaya ?? 0,
      catatan: catatan ?? null,
    });
    res.status(201).json({ success: true, data: perbaikan });
  } catch (err) { next(err); }
}

export async function update(req, res, next) {
  try {
    const perbaikanSaatIni = await Perbaikan.findById(req.params.id);
    if (!perbaikanSaatIni) {
      throw httpError(404, 'Data perbaikan tidak ditemukan');
    }
    const { status, teknisi_id } = req.body;
    if (req.user.role === 'tim_lapangan') {
      // Tim hanya boleh menyentuh perbaikan yang ditugaskan kepadanya.
      if (perbaikanSaatIni.teknisi_id !== req.user.id) {
        throw httpError(403, 'Hanya teknisi yang ditugaskan yang dapat mengubah perbaikan ini');
      }
      // Field terlindungi (biaya, penugasan, bukti selesai) hanya lewat admin.
      const TERLARANG_TIM = ['biaya', 'teknisi_id', 'foto_after_url', 'tanggal_selesai'];
      const dilarang = TERLARANG_TIM.filter((f) => req.body[f] !== undefined);
      if (dilarang.length > 0) {
        throw httpError(400, `Field tidak boleh diubah oleh tim lapangan: ${dilarang.join(', ')}`);
      }
      // Status selesai hanya boleh lahir dari PUT /api/tugas/:id/selesai.
      if (status !== undefined && status !== 'dikerjakan') {
        throw httpError(400, 'Tim lapangan hanya dapat mengubah status perbaikan menjadi dikerjakan, penyelesaian dilakukan lewat penyelesaian tugas');
      }
    }
    // 'selesai' lewat PATCH ditolak untuk semua peran (termasuk admin):
    // tanpa foto after, trigger flip laporan gagal diam-diam dan status
    // perbaikan (selesai) bertentangan dengan laporan (dalam_perbaikan).
    // Penyelesaian yang benar lewat PUT /api/tugas/:id/selesai, yang
    // mewajibkan foto after dan dipakai admin juga.
    if (status === 'selesai') {
      throw httpError(400, 'Status selesai hanya boleh terjadi lewat penyelesaian tugas (PUT /api/tugas/:id/selesai)');
    }
    if (status && !VALID_STATUS.includes(status)) {
      throw httpError(400, `status harus salah satu dari: ${VALID_STATUS.join(', ')}`);
    }
    // tanggal_mulai: saat pekerjaan mulai dikerjakan dan tanggalnya masih
    // kosong (baris lama / dibuat langsung tanpa tanggal), isi hari ini.
    if (status === 'dikerjakan' && !perbaikanSaatIni.tanggal_mulai && req.body.tanggal_mulai === undefined) {
      req.body.tanggal_mulai = new Date().toISOString().slice(0, 10);
    }
    if (teknisi_id) {
      const teknisi = await findUser(teknisi_id);
      if (!teknisi) throw httpError(404, 'Teknisi tidak ditemukan');
      if (teknisi.role !== 'tim_lapangan' && teknisi.role !== 'admin') {
        throw httpError(400, 'User yang ditugaskan harus ber-role tim_lapangan atau admin');
      }
    }
    const perbaikan = await Perbaikan.updateById(req.params.id, req.body);
    // Trigger yang sama seperti PUT /tugas/:id/selesai: kalau perbaikan
    // ini jadi lengkap (selesai + tanggal + foto after), laporan terkait
    // ikut jadi Selesai. Tanpa foto after, laporan tetap dalam_perbaikan.
    await flipLaporanToSelesaiIfComplete(
      await Perbaikan.findById(req.params.id)
    );
    // Baca ulang supaya relasi laporan di respons sudah Selesai.
    const fresh = await Perbaikan.findById(req.params.id);
    res.json({ success: true, data: fresh });
  } catch (err) { next(err); }
}

export async function remove(req, res, next) {
  try {
    if (!(await Perbaikan.findById(req.params.id))) {
      throw httpError(404, 'Data perbaikan tidak ditemukan');
    }
    await Perbaikan.deleteById(req.params.id);
    res.json({ success: true, message: 'Data perbaikan dihapus' });
  } catch (err) { next(err); }
}
