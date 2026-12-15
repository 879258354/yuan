// 元 Review System - Based on Multica's review flow

import { EventEmitter } from "events"
import { issueManager } from "../../issues/src/issue"

// Review Status
export type ReviewStatus = "pending" | "approved" | "rejected"

// Review Request
export interface ReviewRequest {
  id: string
  issueId: string
  status: ReviewStatus
  reviewer?: string
  comments: ReviewComment[]
  reason?: string
  createdAt: Date
  resolvedAt?: Date
}

// Review Comment
export interface ReviewComment {
  id: string
  author: string
  content: string
  createdAt: Date
}

// Review Manager
export class ReviewManager extends EventEmitter {
  private reviews: Map<string, ReviewRequest> = new Map()
  private nextId = 1

  // Request review for an issue
  requestReview(issueId: string): ReviewRequest | null {
    const issue = issueManager.get(issueId)
    if (!issue) return null

    // Transition issue to in_review
    issueManager.transition(issueId, "in_review")

    const review: ReviewRequest = {
      id: `review-${this.nextId++}`,
      issueId,
      status: "pending",
      comments: [],
      createdAt: new Date(),
    }

    this.reviews.set(review.id, review)
    this.emit("review-requested", review, issue)
    return review
  }

  // Approve a review
  approve(reviewId: string, reviewer: string, comment?: string): ReviewRequest | null {
    const review = this.reviews.get(reviewId)
    if (!review || review.status !== "pending") return null

    review.status = "approved"
    review.reviewer = reviewer
    review.resolvedAt = new Date()

    if (comment) {
      review.comments.push({
        id: `comment-${Date.now()}`,
        author: reviewer,
        content: comment,
        createdAt: new Date(),
      })
    }

    // Transition issue to done
    issueManager.transition(review.issueId, "done")

    this.emit("review-approved", review)
    return review
  }

  // Reject a review
  reject(reviewId: string, reviewer: string, reason: string): ReviewRequest | null {
    const review = this.reviews.get(reviewId)
    if (!review || review.status !== "pending") return null

    review.status = "rejected"
    review.reviewer = reviewer
    review.reason = reason
    review.resolvedAt = new Date()

    review.comments.push({
      id: `comment-${Date.now()}`,
      author: reviewer,
      content: `Rejected: ${reason}`,
      createdAt: new Date(),
    })

    // Transition issue back to in_progress
    issueManager.transition(review.issueId, "in_progress")

    this.emit("review-rejected", review)
    return review
  }

  // Get review by ID
  get(reviewId: string): ReviewRequest | undefined {
    return this.reviews.get(reviewId)
  }

  // Get review for an issue
  getReviewForIssue(issueId: string): ReviewRequest | undefined {
    return Array.from(this.reviews.values()).find(r => r.issueId === issueId)
  }

  // Get pending reviews
  getPendingReviews(): ReviewRequest[] {
    return Array.from(this.reviews.values()).filter(r => r.status === "pending")
  }

  // Get all reviews
  getAllReviews(): ReviewRequest[] {
    return Array.from(this.reviews.values())
  }

  // Add comment to review
  addComment(reviewId: string, author: string, content: string): ReviewComment | null {
    const review = this.reviews.get(reviewId)
    if (!review) return null

    const comment: ReviewComment = {
      id: `comment-${Date.now()}`,
      author,
      content,
      createdAt: new Date(),
    }

    review.comments.push(comment)
    this.emit("comment-added", review, comment)
    return comment
  }
}

// Export singleton instance
export const reviewManager = new ReviewManager()
