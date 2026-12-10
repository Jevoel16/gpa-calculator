const express = require('express');
const { readPage } = require('../lib/page');
const requireAuth = require('../middleware/auth');
const Gpa = require('../services/gpa');

const router = express.Router();

// Every route is signed-in only; a GpaError from the service becomes its status and { error } body
function handle(fn) {
  return [
    requireAuth,
    async (req, res) => {
      try {
        await fn(req, res);
      } catch (err) {
        if (err instanceof Gpa.GpaError) return res.status(err.status).json({ error: err.message });
        throw err;
      }
    },
  ];
}

router.post(
  '/save',
  handle(async (req, res) => res.status(201).json(await Gpa.createTerm(req.userId, req.body)))
);

router.get(
  '/history',
  handle(async (req, res) => res.json(await Gpa.listTerms(req.userId, readPage(req.query))))
);

router.post(
  '/calculate-cumulative',
  handle(async (req, res) => res.json(await Gpa.calculateCumulative(req.userId, req.body)))
);

router.get(
  '/cgpa',
  handle(async (req, res) => res.json(await Gpa.listCgpa(req.userId, readPage(req.query))))
);

router.post(
  '/save-cgpa',
  handle(async (req, res) => res.status(201).json(await Gpa.saveCgpa(req.userId, req.body)))
);

router.delete(
  '/cgpa/:id',
  handle(async (req, res) => {
    await Gpa.deleteCgpa(req.userId, req.params.id);
    res.json({ success: true, message: 'CGPA record deleted' });
  })
);

router.put(
  '/:id',
  handle(async (req, res) => res.json(await Gpa.updateTerm(req.userId, req.params.id, req.body)))
);

router.delete(
  '/:id',
  handle(async (req, res) => {
    await Gpa.deleteTerm(req.userId, req.params.id);
    res.json({ success: true, message: 'Term deleted' });
  })
);

module.exports = router;
