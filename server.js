const express = require('express');
const mongoose = require('mongoose');
const fs = require('fs').promises;
const path = require('path');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(express.static('public'));

const STUDENTS_FILE = path.join(__dirname, 'JSON', 'recapsheet', 'students.json');
const MARKS_FILE = path.join(__dirname, 'JSON', 'recapsheet', 'marks.json');
const HEADS_FILE = path.join(__dirname, 'JSON', 'recapsheet', 'heads.json');
const GRADES_FILE = path.join(__dirname, 'JSON', 'recapsheet', 'grades.json');

async function readJson(filePath) {
  const file = await fs.readFile(filePath, 'utf8');
  return JSON.parse(file);
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function readStudents() {
  return readJson(STUDENTS_FILE);
}

async function writeStudents(students) {
  return writeJson(STUDENTS_FILE, students);
}

async function readMarks() {
  return readJson(MARKS_FILE);
}

async function writeMarks(marks) {
  return writeJson(MARKS_FILE, marks);
}

async function readHeads() {
  return readJson(HEADS_FILE);
}

async function readGrades() {
  return readJson(GRADES_FILE);
}

function computeGrade(total, grades) {
  const score = Math.round(total);
  return grades.find((grade) => score >= grade.start && score <= grade.end) || { grade: 'N/A', gpa: 0 };
}

function buildStudentSummary(student, marks, grades) {
  const studentMarks = marks.filter((mark) => mark.regno === student.regno);
  const total = studentMarks.reduce((sum, mark) => sum + mark.marks, 0);
  const gradeInfo = computeGrade(total, grades);

  return {
    regno: student.regno,
    name: student.name,
    total: Math.round(total * 100) / 100,
    grade: gradeInfo.grade,
    gpa: gradeInfo.gpa,
  };
}

async function getStudentDetails(regno) {
  const [students, marks, heads, grades] = await Promise.all([
    readStudents(),
    readMarks(),
    readHeads(),
    readGrades(),
  ]);

  const student = students.find((s) => s.regno === regno);
  if (!student) {
    return null;
  }

  const studentMarks = marks
    .filter((mark) => mark.regno === regno)
    .map((mark) => {
      const head = heads.find((item) => item.hid === mark.hid) || { headname: 'Unknown', total: 0 };
      return {
        mid: mark.mid,
        hid: mark.hid,
        headname: head.headname,
        total: head.total,
        marks: mark.marks,
      };
    });

  const total = studentMarks.reduce((sum, mark) => sum + mark.marks, 0);
  const gradeInfo = computeGrade(Math.round(total * 100) / 100, grades);

  return {
    regno: student.regno,
    name: student.name,
    marks: studentMarks,
    total: Math.round(total * 100) / 100,
    grade: gradeInfo.grade,
    gpa: gradeInfo.gpa,
    heads,
    grades,
  };
}

// Database connection
mongoose.connect('mongodb://127.0.0.1:27017/academic')
  .then(() => console.log('Connected to MongoDB: academic database'))
  .catch((err) => console.error('MongoDB connection error:', err));

// Root route
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Test route
app.get('/api/status', (req, res) => {
  res.json({ status: 'Server is running!' });
});

// Student APIs
app.get('/api/students', async (req, res) => {
  try {
    const [students, marks, grades] = await Promise.all([readStudents(), readMarks(), readGrades()]);
    const list = students.map((student) => buildStudentSummary(student, marks, grades));
    res.json(list);
  } catch (err) {
    res.status(500).json({ error: 'Unable to load students' });
  }
});

app.get('/api/students/:regno', async (req, res) => {
  try {
    const details = await getStudentDetails(req.params.regno);
    if (!details) {
      return res.status(404).json({ error: 'Student not found' });
    }
    res.json(details);
  } catch (err) {
    res.status(500).json({ error: 'Unable to load student details' });
  }
});

app.put('/api/students/:regno', async (req, res) => {
  try {
    const updates = req.body;
    if (!updates || typeof updates.name !== 'string' || !updates.name.trim()) {
      return res.status(400).json({ error: 'Request body must contain a valid name' });
    }

    const students = await readStudents();
    const marks = await readMarks();
    const index = students.findIndex((s) => s.regno === req.params.regno);
    if (index === -1) {
      return res.status(404).json({ error: 'Student not found' });
    }

    const originalRegno = students[index].regno;
    const updatedRegno = typeof updates.regno === 'string' ? updates.regno.trim() : originalRegno;
    if (!updatedRegno) {
      return res.status(400).json({ error: 'Request body must contain a valid regno' });
    }

    if (updatedRegno !== originalRegno) {
      const duplicate = students.some((s) => s.regno === updatedRegno);
      if (duplicate) {
        return res.status(400).json({ error: 'A student with this registration number already exists' });
      }
      students[index].regno = updatedRegno;
      marks.forEach((mark) => {
        if (mark.regno === originalRegno) {
          mark.regno = updatedRegno;
        }
      });
    }

    students[index].name = updates.name.trim();

    if (Array.isArray(updates.marks)) {
      const nextMid = marks.reduce((max, mark) => Math.max(max, mark.mid), 0) + 1;
      updates.marks.forEach((updatedMark) => {
        if (typeof updatedMark.hid !== 'number' || typeof updatedMark.marks !== 'number') {
          return;
        }

        const existingMark = marks.find((mark) => mark.regno === updatedRegno && mark.hid === updatedMark.hid);
        if (existingMark) {
          existingMark.marks = updatedMark.marks;
        } else {
          marks.push({ mid: nextMid, regno: updatedRegno, hid: updatedMark.hid, marks: updatedMark.marks });
        }
      });
    }

    await Promise.all([writeStudents(students), writeMarks(marks)]);
    const details = await getStudentDetails(updatedRegno);
    res.json(details);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Unable to update student' });
  }
});

// THIS is the part that keeps the server open!
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});