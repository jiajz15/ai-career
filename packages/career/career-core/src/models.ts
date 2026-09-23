export interface UserProfile {
  id: string
  name: string
  email: string
  skills: string[]
  targetRoles: string[]
  createdAt: string
  updatedAt: string
}
export interface Resume {
  id: string
  userId: string
  title: string
  rawText: string
  skills: string[]
  experienceYears?: number
  education: string[]
  createdAt: string
  updatedAt: string
}
export interface JobPosting {
  id: string
  title: string
  company: string
  location?: string
  description: string
  requiredSkills: string[]
  sourceUrl?: string
  createdAt: string
  updatedAt: string
}
export interface CareerAssessment {
  id: string
  userId: string
  resumeId?: string
  strengths: string[]
  gaps: string[]
  recommendedRoles: string[]
  summary: string
  createdAt: string
}
export interface JobMatch {
  id: string
  userId: string
  resumeId: string
  jobPostingId: string
  score: number
  matchedSkills: string[]
  missingSkills: string[]
  rationale: string
  createdAt: string
}
export interface CareerPlan {
  id: string
  userId: string
  targetRole: string
  milestones: CareerMilestone[]
  createdAt: string
  updatedAt: string
}
export interface CareerMilestone {
  id: string
  title: string
  description: string
  status: 'pending' | 'in_progress' | 'completed'
  targetDate?: string
}
