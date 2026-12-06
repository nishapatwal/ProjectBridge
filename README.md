# ProjectBridge

### Bridging the Gap Between Businesses and Student Developers

ProjectBridge is an AI-assisted platform that connects businesses with student software development teams to solve real-world problems. It helps clients find suitable student teams through skill-based matching and provides AI-powered mentor recommendations based on specific project requirements.

**Live Demo:** https://project-bridge-phi.vercel.app/

**GitHub:** https://github.com/nishapatwal/ProjectBridge

---

## About the Project

Businesses often struggle to find suitable developers for their technical requirements, while students struggle to gain practical experience working on real-world projects.

ProjectBridge aims to solve this gap by providing a common platform where clients can submit project requirements, student teams can discover opportunities, and mentors can be recommended according to project needs.

## Key Features

- **Role-Based Access:** Separate portals for Clients, Students, and Mentors.
- **Project Submission:** Clients can submit their business challenges and technical requirements.
- **Smart Matching:** Matches project requirements with student team skills and capabilities.
- **AI-Powered Mentor Recommendations:** Uses Google Gemini API to recommend relevant mentors based on the specific project request.
- **Mentor Portal:** Supports mentor-related recommendations and project oversight.
- **Secure Authentication:** Supabase-based authentication and protected routes.
- **Database Security:** PostgreSQL Row Level Security (RLS) for role-based data access.
- **Responsive Interface:** Accessible across desktop and mobile devices.

## How It Works

1. **Client:** Submits a project with its requirements.
2. **Matching:** The platform evaluates relevant student team capabilities.
3. **Mentor Recommendation:** Google Gemini analyzes the project request and helps recommend suitable mentors.
4. **Collaboration:** Students and mentors can participate in the project workflow.

## Technology Stack

| Technology | Purpose |
|---|---|
| Next.js 14 | Frontend and application framework |
| TypeScript | Application development |
| Tailwind CSS | Styling and responsive UI |
| Supabase | Authentication and database |
| PostgreSQL | Data storage |
| Google Gemini API | AI-powered mentor recommendations |
| Vercel | Deployment |

## Getting Started

Clone the repository:

```bash
git clone https://github.com/nishapatwal/ProjectBridge.git
cd ProjectBridge
```

Install dependencies:

```bash
npm install
```

Create a `.env.local` file and configure the required environment variables using `.env.example`.

Run the development server:

```bash
npm run dev
```

Open http://localhost:3000 in your browser.

## Deployment

ProjectBridge is deployed on Vercel.

Live Application: https://project-bridge-phi.vercel.app/

## Project Goal

To create a transparent and accessible ecosystem where businesses can find emerging technical talent, students can gain real-world development experience, and mentors can guide projects through relevant expertise.

---

**Built by Nisha Patwal**
